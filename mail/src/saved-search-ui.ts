// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Saved searches in the sidebar: the Searches section (each with its unread
// count, a click runs it), and the dialogs that save, edit, reorder and
// delete one. Each change is one named commit, so one undo takes it back.
// The logic is saved-search.ts; this file only draws it.
//
// A saved search's name and query come from the file, which anyone may have
// written: shown with textContent, never as markup.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { SavedView } from './model.ts';
import { icon, iconButton, openDialog, count } from './mail-ui.ts';
import {
  viewsOf, unreadCount, viewProblem, addView, editView, removeView, moveView, VIEW_NAME_MAX, VIEW_QUERY_MAX,
} from './saved-search.ts';

export interface SearchesEnv {
  ctx: AppContext;
  tz(): string;
  /** indexed body text, when the index has it */
  body(id: string): string | undefined;
  /** the search running now ('' for none) */
  current(): string;
  /** run this saved search */
  open(v: SavedView): void;
}

/** Enter or Space on a button inside `node` presses that button: the app's
 *  own Enter (open the conversation, views.ts) must not take it. */
export function keepButtonKeys<T extends HTMLElement>(node: T): T {
  node.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && (e.target as Element).closest('button')) e.stopPropagation();
  });
  return node;
}

/** The Searches heading and its list, for the sidebar's scroll area. */
export function searchesSection(env: SearchesEnv): HTMLElement[] {
  const { ctx } = env;
  const views = viewsOf(ctx.store.doc);
  const head = el('div', 'mv-side-head mvs-head');
  head.append(el('span', '', t('Searches')));
  const group = keepButtonKeys(el('div', 'mv-side-group mvs-group'));
  const now = env.current();
  for (const v of views) {
    const b = el('button', 'mv-side-item mvs-item');
    b.type = 'button';
    if (now && now === v.query.trim()) b.setAttribute('aria-current', 'true');
    b.title = v.query;
    b.append(icon('search', 15), el('span', 'mv-side-name', v.name));
    const n = unreadCount(ctx.store.doc, v.query, env.tz(), env.body);
    if (n > 0) b.append(el('span', 'mv-side-count', count(n)));
    b.addEventListener('click', () => env.open(v));
    const edit = iconButton('edit', t('Edit or delete this saved search'), () => editSearchDialog(ctx, v.id));
    edit.classList.add('mv-side-edit');
    const row = el('div', 'mv-side-row');
    row.append(b, edit);
    group.append(row);
  }
  if (!views.length) group.append(el('div', 'mv-side-none', t('Search, then save it here')));
  return [head, group];
}

function fields(name: string, query: string): { box: HTMLElement; name: HTMLInputElement; query: HTMLInputElement; err: HTMLElement } {
  const box = el('div', 'mvs-fields');
  const nameIn = el('input', 'mv-input mvs-name');
  nameIn.type = 'text';
  nameIn.value = name;
  nameIn.maxLength = VIEW_NAME_MAX;
  nameIn.dataset.autofocus = '';
  const queryIn = el('input', 'mv-input mvs-query');
  queryIn.type = 'text';
  queryIn.value = query;
  queryIn.maxLength = VIEW_QUERY_MAX;
  queryIn.spellcheck = false;
  const l1 = el('label', '', t('Name'));
  l1.append(nameIn);
  const l2 = el('label', '', t('Search'));
  l2.append(queryIn);
  const err = el('div', 'mv-field-err');
  box.append(l1, l2, err);
  return { box, name: nameIn, query: queryIn, err };
}

function problemText(p: ReturnType<typeof viewProblem>): string {
  return p === 'name' ? t('Give the search a name.')
    : p === 'query' ? t('Type what to search for.')
      : p === 'taken' ? t('There is already a saved search with that name.') : '';
}

/** Save the search being run under a name. */
export function saveSearchDialog(ctx: AppContext, query: string): void {
  const f = fields(query.slice(0, VIEW_NAME_MAX), query);
  const save = (): void | false => {
    const p = viewProblem(ctx.store.doc, f.name.value, f.query.value);
    if (p) { f.err.textContent = problemText(p); (p === 'query' ? f.query : f.name).focus(); return false; }
    ctx.store.commit((doc) => { addView(doc, f.name.value, f.query.value); }, t('Save search'));
    ctx.toast(t('Saved under Searches. Undo with ⌘Z.'));
  };
  const dlg = openDialog({ title: t('Save search'), cls: 'mvs-dialog', body: [f.box], actions: [{ label: t('Save'), kind: 'primary', run: save }] });
  f.name.select();
  for (const input of [f.name, f.query]) {
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (save() !== false) dlg.close(); } });
  }
}

/** Rename, change the query of, move or delete a saved search. */
export function editSearchDialog(ctx: AppContext, id: string): void {
  const v = viewsOf(ctx.store.doc).find((x) => x.id === id);
  if (!v) return;
  const f = fields(v.name, v.query);
  const save = (): void | false => {
    const p = viewProblem(ctx.store.doc, f.name.value, f.query.value, id);
    if (p) { f.err.textContent = problemText(p); (p === 'query' ? f.query : f.name).focus(); return false; }
    if (f.name.value.trim() === v.name && f.query.value.trim() === v.query) return;
    ctx.store.commit((doc) => editView(doc, id, f.name.value, f.query.value), t('Edit saved search'));
  };
  const at = viewsOf(ctx.store.doc).indexOf(v);
  const last = viewsOf(ctx.store.doc).length - 1;
  const move = (by: -1 | 1) => ctx.store.commit((doc) => { moveView(doc, id, by); }, t('Move saved search'));
  const actions = [
    { label: t('Delete'), kind: 'danger' as const, tip: t('Removes the saved search. No mail is changed.'),
      run: () => { ctx.store.commit((doc) => removeView(doc, id), t('Delete saved search')); } },
    ...(at > 0 ? [{ label: t('Move up'), run: () => move(-1) }] : []),
    ...(at < last ? [{ label: t('Move down'), run: () => move(1) }] : []),
    { label: t('Save'), kind: 'primary' as const, run: save },
  ];
  const dlg = openDialog({ title: t('Edit saved search'), cls: 'mvs-dialog', body: [f.box], actions });
  for (const input of [f.name, f.query]) {
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (save() !== false) dlg.close(); } });
  }
}
