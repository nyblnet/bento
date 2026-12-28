// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// @mentions, assignment and comment filters — the UI. The rules (what a
// mention is, who a name is, which thread passes which filter) are pure and
// live in mentioncore.ts, where the node rig can reach them.
//
// What this adds to comments.ts, through its hooks rather than its markup:
//  · an @-autocomplete on every comment textarea (reply, edit) — names this
//    document knows, plus live collaborators and you;
//  · a mention drawn as a chip when a message is shown (the stored text stays
//    plain "@Name" — see mentioncore.ts for why);
//  · "Assign…" on an open thread, and an assignee chip on its card;
//  · filters over the Comments panel — All, Open, Resolved, Assigned to me,
//    Mentions me — with previous/next to walk the ones shown.
//
// Names are self-asserted, and the assign picker says so in one line.

import './mentions.css';
import { registerReady, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';
import {
  commentHooks, refreshComments, mutateThread, select, setAssignee, assigneeName, knownAuthor,
  type CommentThread,
} from './comments.ts';
import {
  knownNames, findMentions, mentionQuery, suggest, passes, sameName, cleanName,
  FILTERS, type CommentFilter,
} from './mentioncore.ts';

const FILTER_KEY = 'bento-type-comment-filter';

let ctxRef: FeatureContext | null = null;
/** The thread the panel's previous/next last landed on — view state. */
let cursor: string | null = null;

const me = (): string => cleanName(knownAuthor()) ?? '';

function filterNow(): CommentFilter {
  try {
    const v = localStorage.getItem(FILTER_KEY) as CommentFilter | null;
    return v && FILTERS.includes(v) ? v : 'all';
  } catch { return 'all'; }
}
function setFilter(f: CommentFilter): void {
  try { f === 'all' ? localStorage.removeItem(FILTER_KEY) : localStorage.setItem(FILTER_KEY, f); }
  catch { /* storage blocked — the choice lasts until reload */ }
  memFilter = f;
}
let memFilter: CommentFilter | null = null;
const currentFilter = (): CommentFilter => memFilter ?? filterNow();

/**
 * Everyone a mention or an assignment can name, right now.
 *
 * MEMOIZED. The panel and the margin rebuild every card on every commit — a
 * keystroke — and the chip renderer asks for the names once per MESSAGE, so an
 * uncached knownNames (all threads, every block's marks, a sort) was
 * messages × (threads + blocks) per keystroke. The list is recomputed only when
 * the document changed (store.on bumps `docVersion`), your name changed, or the
 * set of live collaborators changed; `knownNamesCalls` counts the recomputes so
 * the browser rig can hold this to one per repaint.
 */
let docVersion = 0;
let cache: { key: string; list: string[] } | null = null;
let knownNamesCalls = 0;
function names(): string[] {
  if (!ctxRef) return [];
  const extra: unknown[] = [me()];
  try {
    const sync = (window as unknown as { bento?: { sync?: { peers?: () => Array<{ name?: unknown }> } } }).bento?.sync;
    for (const p of sync?.peers?.() ?? []) extra.push(p?.name);
  } catch { /* no live session */ }
  const key = `${docVersion}\u0000${extra.map(x => typeof x === 'string' ? x : '').join('\u0000')}`;
  if (cache?.key !== key) {
    knownNamesCalls++;
    cache = { key, list: knownNames(ctxRef.store.doc, extra) };
  }
  return cache.list;
}

const filterLabel = (f: CommentFilter): string => ({
  all: t('All'),
  open: t('Unresolved'),
  resolved: t('Resolved'),
  mine: t('Assigned to me'),
  mentions: t('Mentions me'),
})[f];

// ───────────────────────────────────────────────────────── chips in messages

commentHooks.text = (el, text) => {
  el.replaceChildren();
  const found = findMentions(text, names());
  if (!found.length) { el.textContent = text; return; }
  const mine = me();
  let at = 0;
  for (const m of found) {
    if (m.from > at) el.append(document.createTextNode(text.slice(at, m.from)));
    const chip = document.createElement('span');
    chip.className = 't-mention' + (mine && sameName(m.name, mine) ? ' me' : '');
    chip.textContent = text.slice(m.from, m.to);     // as typed, not as listed
    el.append(chip);
    at = m.to;
  }
  if (at < text.length) el.append(document.createTextNode(text.slice(at)));
};

// ───────────────────────────────────────────────────── assignee on the cards

commentHooks.decorate = (_ctx, th, card) => {
  const who = assigneeName(th);
  if (!who) return;
  const chip = document.createElement('div');
  const mine = me();
  chip.className = 't-cmt-assignee' + (mine && sameName(who, mine) ? ' me' : '');
  chip.textContent = t('Assigned to {name}', { name: who });
  card.prepend(chip);
};

commentHooks.actions = (ctx, th, box) => {
  const row = document.createElement('div');
  row.className = 't-cmt-assignrow';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 't-cmt-assignbtn';
  const assigned = !!assigneeName(th);
  btn.textContent = assigned ? t('Reassign…') : t('Assign…');
  btn.addEventListener('click', e => { e.stopPropagation(); openAssign(ctx, th, btn); });
  row.append(btn);
  if (assigned) {
    const un = document.createElement('button');
    un.type = 'button';
    un.className = 't-cmt-assignbtn';
    un.textContent = t('Unassign');
    un.addEventListener('click', e => { e.stopPropagation(); mutateThread(ctx, th.id, cur => setAssignee(cur, undefined)); });
    row.append(un);
  }
  box.append(row);
};

/** The assign picker: known names, or type one. One commit = one ⌘Z. */
function openAssign(ctx: FeatureContext, th: CommentThread, anchor: HTMLElement): void {
  closePop();
  const pop = document.createElement('div');
  pop.className = 't-mention-pop t-assign-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', t('Assign this comment'));
  pop.setAttribute('data-bento-transient', '');
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 't-assign-input';
  input.placeholder = t('Name');
  input.maxLength = 80;
  input.setAttribute('aria-label', t('Name'));
  const list = document.createElement('div');
  list.setAttribute('role', 'listbox');
  list.className = 't-mention-list';
  const note = document.createElement('div');
  note.className = 't-assign-note';
  note.textContent = t('Names are what people call themselves here — anyone can type any name.');
  pop.append(input, list, note);

  let items: string[] = [];
  let active = 0;
  const all = names();
  const paint = () => {
    const q = input.value.trim();
    items = suggest(all, q);
    if (q && !items.some(n => sameName(n, q))) items.push(q);
    active = Math.min(active, Math.max(0, items.length - 1));
    fillList(list, items, active, n => commit(n));
  };
  const commit = (who: string) => {
    const n = cleanName(who);
    closePop();
    if (!n) return;
    mutateThread(ctx, th.id, cur => setAssignee(cur, n));
  };
  input.addEventListener('input', () => { active = 0; paint(); });
  input.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(items.length - 1, active + 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) commit(items[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); closePop(); anchor.focus(); }
  });
  paint();
  showPop(pop, anchor.getBoundingClientRect());
  input.focus();
}

// ─────────────────────────────────────────────────────────── the panel head

commentHooks.filter = th => passes(th, currentFilter(), me());

commentHooks.panelHead = (ctx, host, threads) => {
  const bar = document.createElement('div');
  bar.className = 't-cmt-filters';
  bar.setAttribute('role', 'radiogroup');
  bar.setAttribute('aria-label', t('Show comments'));
  const f = currentFilter();
  const mine = me();
  for (const k of FILTERS) {
    const n = threads.filter(th => passes(th, k, mine)).length;
    if ((k === 'mine' || k === 'mentions') && !mine) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 't-cmt-filter' + (k === f ? ' on' : '');
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(k === f));
    b.dataset.filter = k;
    b.textContent = `${filterLabel(k)} ${n}`;
    b.addEventListener('click', e => { e.stopPropagation(); setFilter(k); cursor = null; refreshComments(); });
    bar.append(b);
  }
  const shown = threads.filter(th => passes(th, f, mine));
  if (shown.length > 1) {
    const step = (dir: 1 | -1) => {
      const i = shown.findIndex(th => th.id === cursor);
      const next = shown[(i < 0 ? (dir > 0 ? 0 : shown.length - 1) : (i + dir + shown.length) % shown.length)];
      cursor = next.id;
      select(ctx, next.id);
    };
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 't-cmt-step';
    prev.textContent = '‹';
    prev.title = t('Previous comment');
    prev.setAttribute('aria-label', t('Previous comment'));
    prev.addEventListener('click', e => { e.stopPropagation(); step(-1); });
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 't-cmt-step';
    next.textContent = '›';
    next.title = t('Next comment');
    next.setAttribute('aria-label', t('Next comment'));
    next.addEventListener('click', e => { e.stopPropagation(); step(1); });
    bar.append(prev, next);
  }
  host.append(bar);
};

// ───────────────────────────────────────────────── @-autocomplete in a box

let pop: HTMLElement | null = null;
let popOwner: HTMLTextAreaElement | null = null;
let popItems: string[] = [];
let popActive = 0;
let popStart = 0;
let composing = false;

function closePop(): void {
  pop?.remove();
  pop = null;
  popOwner = null;
}

function showPop(el: HTMLElement, at: { left: number; bottom: number; top?: number }): void {
  document.body.append(el);
  pop = el;
  const w = el.offsetWidth, h = el.offsetHeight;
  let left = Math.min(at.left, innerWidth - w - 8);
  let top = at.bottom + 4;
  if (top + h > innerHeight - 8 && at.top !== undefined) top = Math.max(8, at.top - h - 4);
  left = Math.max(8, left);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

function fillList(list: HTMLElement, items: string[], active: number, pick: (n: string) => void): void {
  list.replaceChildren();
  items.forEach((n, i) => {
    const o = document.createElement('div');
    o.className = 't-mention-opt' + (i === active ? ' on' : '');
    o.setAttribute('role', 'option');
    o.setAttribute('aria-selected', String(i === active));
    o.textContent = n;
    o.addEventListener('mousedown', e => { e.preventDefault(); pick(n); });
    list.append(o);
  });
}

/**
 * Where the caret of a textarea is on screen — the mirror technique: a hidden
 * copy with the same box and text up to the caret, and a marker at the end.
 */
function caretRect(ta: HTMLTextAreaElement): { left: number; top: number; bottom: number } {
  const cs = getComputedStyle(ta);
  const m = document.createElement('div');
  for (const p of ['boxSizing', 'width', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth',
    'borderBottomWidth', 'borderLeftWidth', 'textTransform', 'wordSpacing', 'tabSize'] as const) {
    (m.style as unknown as Record<string, string>)[p] = cs[p] as string;
  }
  m.style.position = 'absolute';
  m.style.visibility = 'hidden';
  m.style.whiteSpace = 'pre-wrap';
  m.style.overflowWrap = 'break-word';
  m.style.top = '0';
  m.style.left = '-9999px';
  m.textContent = ta.value.slice(0, ta.selectionEnd ?? ta.value.length);
  const mark = document.createElement('span');
  mark.textContent = '\u200b';
  m.append(mark);
  document.body.append(m);
  const r = ta.getBoundingClientRect();
  const top = r.top + mark.offsetTop - ta.scrollTop;
  const left = r.left + mark.offsetLeft - ta.scrollLeft;
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
  m.remove();
  return { left, top, bottom: top + lh };
}

const isCommentBox = (el: EventTarget | null): el is HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement && !!el.closest('.t-cmt-layer, #commentsHost');

function updateMentionPop(ta: HTMLTextAreaElement): void {
  if (composing) return;
  const end = ta.selectionEnd ?? 0;
  if (ta.selectionStart !== end) { closePop(); return; }
  const q = mentionQuery(ta.value.slice(0, end));
  const items = q ? suggest(names(), q.query) : [];
  if (!q || !items.length) { if (popOwner === ta) closePop(); return; }
  popStart = q.start;
  popItems = items;
  if (popOwner !== ta || !pop) {
    closePop();
    const el = document.createElement('div');
    el.className = 't-mention-pop';
    el.setAttribute('data-bento-transient', '');
    const list = document.createElement('div');
    list.className = 't-mention-list';
    list.setAttribute('role', 'listbox');
    list.id = 't-mention-list';
    el.append(list);
    popActive = 0;
    showPop(el, caretRect(ta));
    popOwner = ta;
    ta.setAttribute('aria-controls', list.id);
    ta.setAttribute('aria-autocomplete', 'list');
  }
  popActive = Math.min(popActive, items.length - 1);
  fillList(pop!.firstElementChild as HTMLElement, items, popActive, n => pickMention(ta, n));
  const r = caretRect(ta);
  pop!.style.left = `${Math.max(8, Math.min(r.left, innerWidth - pop!.offsetWidth - 8))}px`;
  pop!.style.top = `${r.bottom + 4}px`;
}

function pickMention(ta: HTMLTextAreaElement, name: string): void {
  const end = ta.selectionEnd ?? ta.value.length;
  const after = ta.value.slice(end);
  const insert = `@${name}` + (after.startsWith(' ') ? '' : ' ');
  ta.value = ta.value.slice(0, popStart) + insert + after;
  const caret = popStart + insert.length;
  ta.setSelectionRange(caret, caret);
  closePop();
  ta.focus();
}

document.addEventListener('compositionstart', e => {
  if (!isCommentBox(e.target)) return;
  composing = true;
  if (popOwner === e.target) closePop();
}, true);
document.addEventListener('compositionend', e => {
  if (!isCommentBox(e.target)) return;
  composing = false;
  updateMentionPop(e.target);
}, true);
document.addEventListener('input', e => { if (isCommentBox(e.target)) updateMentionPop(e.target); }, true);
document.addEventListener('keydown', e => {
  if (!pop || !popOwner || e.target !== popOwner || e.isComposing || composing) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    popActive = (popActive + (e.key === 'ArrowDown' ? 1 : -1) + popItems.length) % popItems.length;
    fillList(pop.firstElementChild as HTMLElement, popItems, popActive, n => pickMention(popOwner!, n));
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault();
    e.stopPropagation();
    pickMention(popOwner, popItems[popActive]);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closePop();
  }
}, true);
document.addEventListener('mousedown', e => {
  if (pop && !pop.contains(e.target as Node) && e.target !== popOwner) closePop();
}, true);
document.addEventListener('focusout', e => {
  if (pop && popOwner && e.target === popOwner) setTimeout(() => {
    if (pop && !pop.contains(document.activeElement)) closePop();
  }, 0);
}, true);

registerReady(ctx => {
  ctxRef = ctx;
  ctx.store.on(() => { docVersion++; });
  // read-only scripting surface; the rig reads the recompute count from it
  const w = window as unknown as { bento?: Record<string, unknown> };
  if (w.bento) w.bento.mentions = { names, filter: currentFilter, stats: () => ({ knownNamesCalls }) };
  // Your name changed in another tab, or in Settings — "Assigned to me" and
  // the chips that say "you" follow it.
  addEventListener('storage', e => { if (e.key === 'bento-author' || e.key === FILTER_KEY) { memFilter = null; refreshComments(); } });
  refreshComments();
});

/** Scripting surface for rigs and agents (PLATFORM §7 spirit): read only. */
export const mentionsApi = { names, filter: currentFilter, setFilter: (f: CommentFilter) => { setFilter(f); refreshComments(); } };
