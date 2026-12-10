// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// ⌘K: search every command, jump to any folder or label, or search the mail.
// ↑↓ choose, Enter runs, Esc closes. Slides' palette (editor/commands.ts),
// with one row slides has no use for: when the words match no command, or
// as the last row, "Search mail for …" runs them as a search.
//
// Every row is built with textContent: folder and label names come from the file.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { keyName, rank, type Command } from './commands.ts';
import type { AppContext, ViewName } from './ctx.ts';

const RECENT = 'bento-mail-cmd-recent';
const recent = (): string[] => { try { const v = JSON.parse(localStorage.getItem(RECENT) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
const remember = (id: string) => { try { localStorage.setItem(RECENT, JSON.stringify([id, ...recent().filter((x) => x !== id)].slice(0, 8))); } catch { /* private mode */ } };

export function openPalette(ctx: AppContext, view: ViewName, searchMail: (q: string) => void): void {
  document.querySelector('.m-cmdk-overlay')?.remove();
  const opener = document.activeElement as HTMLElement | null;
  const overlay = el('div', 'm-cmdk-overlay');
  const box = el('div', 'm-cmdk');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', t('Command palette'));
  const input = el('input', 'm-cmdk-input');
  input.type = 'text';
  input.placeholder = t('Type a command, a folder, or words to search…');
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'm-cmdk-list');
  const list = el('ul', 'm-cmdk-list');
  list.id = 'm-cmdk-list';
  list.setAttribute('role', 'listbox');
  box.append(input, list);
  overlay.append(box);

  const cmds = ctx.commands.offered(view).filter((c) => c.id !== 'app.palette');
  let shown: Command[] = [];
  let at = 0;
  const paint = () => {
    const q = input.value.trim();
    shown = rank(cmds, q, recent());
    if (q) shown.push({ id: 'palette.search', group: 'go', label: () => t('Search mail for “{q}”', { q }), run: () => searchMail(q) });
    at = Math.min(at, Math.max(0, shown.length - 1));
    list.replaceChildren(...shown.map((c, i) => {
      const li = el('li', c.id === 'palette.search' ? 'm-cmdk-search' : '');
      li.id = `m-cmdk-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === at));
      li.dataset.cmd = c.id;
      li.append(el('span', 'm-cmdk-label', c.label()));
      const keys = c.shown ? [c.shown] : (c.keys ?? []).slice(0, 1).map(keyName);
      if (keys.length) {
        const k = el('span', 'm-cmdk-keys');
        for (const x of keys) k.append(el('kbd', '', x));
        li.append(k);
      }
      li.addEventListener('pointerdown', (e) => { e.preventDefault(); runAt(i); });
      return li;
    }));
    if (!shown.length) list.append(el('li', 'm-cmdk-empty', t('No matching command')));
    input.setAttribute('aria-activedescendant', shown.length ? `m-cmdk-${at}` : '');
    list.children[at]?.scrollIntoView?.({ block: 'nearest' });
  };
  // Esc and a run hand focus back to where ⌘K was pressed; a click elsewhere keeps its own
  const close = (restore = false) => { overlay.remove(); if (restore && opener?.isConnected) opener.focus({ preventScroll: true }); };
  const runAt = (i: number) => {
    const c = shown[i];
    if (!c) return;
    close(true);
    if (c.id !== 'palette.search') remember(c.id);
    c.run();
  };
  input.addEventListener('input', () => { at = 0; paint(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the app's own keys stay out of the palette
    if (e.isComposing || e.keyCode === 229) return; // Enter ends an IME composition, it does not run
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); at = (at + 1) % Math.max(1, shown.length); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); at = (at - 1 + shown.length) % Math.max(1, shown.length); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); runAt(at); }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (!box.contains(document.activeElement)) close(); }, 0));
  overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) close(); });
  document.body.append(overlay);
  paint();
  input.focus();
}
