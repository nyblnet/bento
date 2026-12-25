// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// ⌘K: run any command by name, go to any folder or label, or search the mail.
// ↑↓ choose, Enter runs, Esc closes. Slides' palette (editor/commands.ts) with
// one row slides has no use for: the last one runs the typed words as a search.
//
// Built on openDialog, so it is a dialog like any other here: the page's keys
// stay out of it, focus goes back where it was, and nothing opens behind it.
//
// From the search box it opens empty and leaves the search as it is: the
// person asked for a command, not to lose what they typed. Esc goes back there.
//
// Every row is built with textContent: folder and label names come from the
// file, and from mail a stranger wrote.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { keyName, rank, type Command } from './commands.ts';
import { openDialog, mem } from './mail-ui.ts';
import type { AppContext, ViewName } from './ctx.ts';

const RECENT = 'bento-mail-cmd-recent';
function recent(): string[] {
  try { const v = JSON.parse(mem.get(RECENT) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
}

export function openPalette(ctx: AppContext, view: ViewName, searchMail: (q: string) => void): void {
  const input = el('input', 'm-cmdk-input');
  input.type = 'text';
  input.placeholder = t('Type a command, a folder, or words to search…');
  input.setAttribute('aria-label', input.placeholder);
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'm-cmdk-list');
  const list = el('ul', 'm-cmdk-list');
  list.id = 'm-cmdk-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', t('Commands'));

  const cmds = ctx.commands.offered(view).filter((c) => c.id !== 'app.palette');
  let shown: Command[] = [];
  let at = 0;

  const keysOf = (c: Command): string[] => (c.shown ? [c.shown] : c.keys?.length ? [keyName(c.keys[0])] : c.seq ?? []);
  const paint = () => {
    Array.from(list.children).forEach((li, i) => li.setAttribute('aria-selected', String(i === at)));
    const on = list.children[at];
    if (on) { input.setAttribute('aria-activedescendant', on.id); on.scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  };
  const render = () => {
    const q = input.value.trim();
    shown = rank(cmds, q, recent());
    if (q) shown.push({ id: 'palette.search', group: 'go', label: () => t('Search mail for “{q}”', { q }), run: () => searchMail(q) });
    at = 0;
    list.replaceChildren(...shown.map((c, i) => {
      const li = el('li', c.id === 'palette.search' ? 'm-cmdk-search' : '');
      li.id = `m-cmdk-${i}`;
      li.setAttribute('role', 'option');
      li.dataset.cmd = c.id;
      li.append(el('span', 'm-cmdk-label', c.label()));
      const keys = keysOf(c);
      if (keys.length) {
        const box = el('span', 'm-cmdk-keys');
        for (const k of keys) box.append(el('kbd', 'm-kbd', k));
        li.append(box);
      }
      // a click, never a press: a scroll on a phone starts with a press
      li.addEventListener('mousedown', (e) => e.preventDefault());
      li.addEventListener('click', () => go(c));
      return li;
    }));
    paint();
  };
  const go = (c: Command | undefined) => {
    if (!c) return;
    dlg.close();
    if (c.id !== 'palette.search') mem.set(RECENT, JSON.stringify([c.id, ...recent().filter((x) => x !== c.id)].slice(0, 8)));
    c.run();
  };
  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;   // Enter ends an IME composition, it does not run
    if (e.key === 'ArrowDown') at = (at + 1) % shown.length;
    else if (e.key === 'ArrowUp') at = (at - 1 + shown.length) % shown.length;
    else if (e.key === 'Enter') { e.preventDefault(); go(shown[at]); return; }
    else return;
    e.preventDefault();
    paint();
  });

  const dlg = openDialog({ title: t('Command palette'), cls: 'm-cmdk', body: [input, list], actions: [], cancel: '' });
  render();
}
