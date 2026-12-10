// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The view switch: Mail | Calendar in the bar, one container each under it.
// Which one is open is viewer state (localStorage, keyed by docId), never in
// the file.

import { el, button } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext, View, ViewName } from './ctx.ts';
import type { Store } from './store.ts';
import type { Chrome } from './chrome.ts';
import { mountMailView } from './mailview.ts';
import { mountCalendarView } from './calview.ts';
import { Commands, withKey } from './commands.ts';
import { overlayOpen } from './mail-ui.ts';
import { openPalette } from './palette.ts';
import { openFileMenu, openSaveMenu, openHelpMenu, openShortcuts, openPreferences, openAbout } from './appmenus.ts';

const NAMES: ViewName[] = ['mail', 'calendar'];

const mem = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export function viewerTz(): string {
  const chosen = mem.get('bento-mail-tz');
  if (chosen) { try { new Intl.DateTimeFormat('en', { timeZone: chosen }); return chosen; } catch { /* fall through */ } }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function mountViews(store: Store, chrome: Chrome, save: (forcePicker?: boolean) => void | Promise<void>): AppContext {
  const key = `bento-mail-view-${store.doc.docId}`;
  const boxes = {} as Record<ViewName, HTMLElement>;
  const tabs = {} as Record<ViewName, HTMLButtonElement>;
  const views = {} as Record<ViewName, View>;
  let current: ViewName = mem.get(key) === 'calendar' ? 'calendar' : 'mail';

  const toastBox = el('div', 'm-toast');
  toastBox.setAttribute('role', 'status');
  toastBox.hidden = true;
  const toastText = el('span', 'm-toast-text');
  // Undo on the toast takes back the change the toast announced, and only
  // that one: a later change retires the button (the rev check below).
  let toastRev = -1;
  const toastUndo = button('m-toast-undo', () => {
    if (store.rev === toastRev && store.canUndo) store.undo();
    toastBox.hidden = true;
  });
  toastBox.append(toastText, toastUndo);
  let toastTimer = 0;

  const commands = new Commands();
  const ctx: AppContext = {
    store, chrome, viewerTz, commands,
    prefsChanged() { views[current].shown?.(); },
    toast(text, undoable = false) {
      toastText.textContent = text;
      toastUndo.textContent = t('Undo');
      toastUndo.title = t('Undo (⌘Z)');
      toastUndo.hidden = !undoable;
      toastRev = undoable ? store.rev : -1;
      toastBox.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => { toastBox.hidden = true; }, undoable ? 6000 : 4000);
    },
    show(view) {
      current = view;
      mem.set(key, view);
      for (const n of NAMES) {
        boxes[n].hidden = n !== view;
        tabs[n].setAttribute('aria-pressed', String(n === view));
      }
      views[view].shown?.();
    },
  };

  const seg = el('div', 'm-seg');
  seg.setAttribute('role', 'group');
  const label = (n: ViewName) => (n === 'mail' ? t('Mail') : t('Calendar'));
  for (const n of NAMES) {
    const b = button('m-segbtn', () => ctx.show(n));
    b.textContent = label(n);
    b.title = withKey(label(n), n === 'mail' ? '1' : '2');
    b.dataset.view = n;
    tabs[n] = b;
    seg.append(b);
    const box = el('section', `m-view m-view-${n}`);
    boxes[n] = box;
    chrome.main.append(box);
  }
  chrome.bar.insertBefore(seg, chrome.tools);
  document.body.append(toastBox);

  views.mail = mountMailView(boxes.mail, ctx);
  views.calendar = mountCalendarView(boxes.calendar, ctx);

  // The app's own commands. The views add theirs when they mount.
  commands.add(
    { id: 'view.mail', group: 'go', label: () => t('Go to mail'), keys: ['1'], run: () => ctx.show('mail') },
    { id: 'view.calendar', group: 'go', label: () => t('Go to the calendar'), keys: ['2'], run: () => ctx.show('calendar') },
    { id: 'file.save', group: 'file', label: () => t('Save'), shown: '⌘S', run: () => void save() },
    { id: 'file.save-as', group: 'file', label: () => t('Save as…'), shown: '⇧⌘S', run: () => void save(true) },
    { id: 'app.undo', group: 'app', label: () => t('Undo'), shown: '⌘Z', enabled: () => store.canUndo, run: () => { store.undo(); } },
    { id: 'app.redo', group: 'app', label: () => t('Redo'), shown: '⇧⌘Z', enabled: () => store.canRedo, run: () => { store.redo(); } },
    { id: 'app.shortcuts', group: 'app', label: () => t('Keyboard shortcuts'), keys: ['?'], run: () => openShortcuts(ctx) },
    { id: 'app.preferences', group: 'app', label: () => t('Preferences'), shown: '⌘,', run: () => openPreferences(ctx) },
    { id: 'app.about', group: 'app', label: () => t('About bento/mail'), run: () => openAbout() },
  );

  commands.add({ id: 'app.palette', group: 'app', label: () => t('Command palette'), shown: '⌘K', run: () => openPalette(ctx, current, (q) => { ctx.show('mail'); views.mail.search?.(q); }) });
  store.on(() => { if (toastRev >= 0 && store.rev !== toastRev) toastUndo.hidden = true; });

  chrome.logo.addEventListener('click', () => openFileMenu(ctx, chrome.logo));
  chrome.saveMore.addEventListener('click', () => openSaveMenu(ctx, chrome.saveMore));
  chrome.keysBtn.addEventListener('click', () => commands.run('app.shortcuts'));
  chrome.helpBtn.addEventListener('click', () => openHelpMenu(ctx, chrome.helpBtn));
  chrome.prefsBtn.addEventListener('click', () => commands.run('app.preferences'));

  addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    const typing = !!target && (target.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && e.key.toLowerCase() === 'z' && !typing) {
      e.preventDefault();
      if (e.shiftKey) store.redo(); else store.undo();
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (!overlayOpen() && !views[current].busy?.()) commands.run('app.palette');
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && e.key === ',') {
      e.preventDefault();
      if (!overlayOpen() && !views[current].busy?.()) commands.run('app.preferences');
      return;
    }
    if (typing || mod || e.altKey) return;
    // The view's own hand-coded keys first: the arrows and Esc branch on what
    // is open, and an open dialog keeps every other key for itself.
    if (views[current].key?.(e)) { e.preventDefault(); return; }
    if (overlayOpen() || views[current].busy?.()) return;
    const c = commands.forKey(e.key, current);
    if (c && (!c.enabled || c.enabled())) { e.preventDefault(); c.run(); }
  });

  ctx.show(current);
  return ctx;
}
