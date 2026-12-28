// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A small type-to-filter list: "g l" (go to a label) and "g f" (go to a
// folder). A dialog holding a combobox field and a listbox under it: typing
// filters, ↑ ↓ move, Enter goes, Esc closes (openDialog's Esc), a click goes.
// Focus stays in the field the whole time; the active row is announced
// through aria-activedescendant.
//
// Names here are folder and label names, which arrive in mail a stranger
// wrote (an imported mbox, a server's folder list): textContent only, the
// colour through hex() only.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { openDialog, icon } from './mail-ui.ts';

export interface PickerItem {
  id: string;
  label: string;
  /** a colour dot, already validated by hex() */
  dot?: string;
  icon?: string;
}

let seq = 0;

/** Rows matching `text`: those starting with it first, then those containing
 *  it, each in the given order. Case- and accent-insensitive. */
export function filterItems<T extends { label: string }>(items: readonly T[], text: string): T[] {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const q = fold(text.trim());
  if (!q) return items.slice();
  const starts: T[] = [], has: T[] = [];
  for (const it of items) {
    const l = fold(it.label);
    if (l.startsWith(q)) starts.push(it);
    else if (l.includes(q)) has.push(it);
  }
  return starts.concat(has);
}

export function openPicker(opts: {
  title: string; placeholder: string; empty: string;
  /** shown instead of `empty` when there is nothing to pick at all */
  nothing: string;
  items: PickerItem[]; pick: (id: string) => void;
}): void {
  const n = ++seq;
  const field = el('input', 'mv-input m-pick-field');
  field.type = 'text';
  field.autocomplete = 'off';
  field.spellcheck = false;
  field.placeholder = opts.placeholder;
  field.setAttribute('role', 'combobox');
  field.setAttribute('aria-label', opts.placeholder);
  field.setAttribute('aria-expanded', 'true');
  field.setAttribute('aria-autocomplete', 'list');
  field.setAttribute('aria-controls', `m-pick-${n}`);
  const list = el('div', 'm-pick-list');
  list.id = `m-pick-${n}`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', opts.title);
  const none = el('div', 'm-pick-none', opts.items.length ? opts.empty : opts.nothing);

  let shown: PickerItem[] = [];
  let active = 0;
  let done = false;

  const go = (it: PickerItem | undefined) => {
    if (!it || done) return;
    done = true;
    dlg.close();
    opts.pick(it.id);
  };

  const paint = () => {
    const rows = list.querySelectorAll<HTMLElement>('.m-pick-row');
    rows.forEach((r, i) => r.setAttribute('aria-selected', String(i === active)));
    const on = rows[active];
    if (on) { field.setAttribute('aria-activedescendant', on.id); on.scrollIntoView({ block: 'nearest' }); }
    else field.removeAttribute('aria-activedescendant');
  };

  const render = () => {
    shown = filterItems(opts.items, field.value);
    active = 0;
    list.replaceChildren();
    shown.forEach((it, i) => {
      const row = el('div', 'm-pick-row');
      row.id = `m-pick-${n}-${i}`;
      row.setAttribute('role', 'option');
      if (it.dot) { const d = el('span', 'mv-dot'); d.style.background = it.dot; row.append(d); }
      else if (it.icon) row.append(icon(it.icon));
      row.append(el('span', 'm-pick-label', it.label));
      // a click, never a press: a scroll on a phone starts with a press
      row.addEventListener('click', () => go(it));
      row.addEventListener('mousedown', (e) => e.preventDefault());   // keep focus in the field
      list.append(row);
    });
    none.hidden = shown.length > 0;
    paint();
  };

  field.addEventListener('input', render);
  field.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const last = shown.length - 1;
    if (e.key === 'ArrowDown') active = active >= last ? 0 : active + 1;
    else if (e.key === 'ArrowUp') active = active <= 0 ? Math.max(0, last) : active - 1;
    else if (e.key === 'Home' && !field.value) active = 0;
    else if (e.key === 'End' && !field.value) active = Math.max(0, last);
    else if (e.key === 'Enter') { e.preventDefault(); go(shown[active]); return; }
    else return;
    e.preventDefault();
    paint();
  });

  const dlg = openDialog({ title: opts.title, cls: 'm-pick', body: [field, list, none], actions: [], cancel: '' });
  render();
  field.focus();
}

/** "Go to a label" and "Go to a folder" share their wording here. */
export const pickerText = {
  label: () => ({ title: t('Go to a label'), placeholder: t('Type a label name'), empty: t('No label matches'), nothing: t('There are no labels yet.') }),
  folder: () => ({ title: t('Go to a folder'), placeholder: t('Type a folder name'), empty: t('No folder matches'), nothing: t('There are no folders yet.') }),
};
