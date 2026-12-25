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
import { Commands, withKey, appleKeys } from './commands.ts';
import { mountKeySeq } from './goto.ts';
import { overlayOpen } from './mail-ui.ts';
import { openPalette } from './palette.ts';
import { announce, speakUndo } from './announce.ts';
import { installSnippetCommands } from './snippets-ui.ts';
import { mountMeetings } from './meetings-ui.ts';
import { registerFormatCommands } from './compose-format.ts';
import { wireTips } from './tips.ts';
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

  // drawn for the eye; read aloud once, through announce() (announce.ts)
  const toastBox = el('div', 'm-toast');
  speakUndo(store);
  toastBox.hidden = true;
  const toastText = el('span', 'm-toast-text');
  // Undo on the toast takes back the change the toast announced and no other:
  // it is there while that change is the one the next undo takes back. A snooze
  // ending or a sync in between is no such change, and leaves it there.
  let toastStep = 0;
  const toastUndo = button('m-toast-undo', () => {
    const had = toastBox.contains(document.activeElement);
    if (toastStep && store.undoStep === toastStep) store.undo();
    toastBox.hidden = true;
    if (had) views[current].focusList?.();   // the button is gone: Tab goes on from the list
  });
  toastBox.append(toastText);
  store.on(() => { if (toastStep && store.undoStep !== toastStep) { toastStep = 0; toastUndo.remove(); } });
  let toastTimer = 0;
  const hideToast = () => {
    // not from under the pointer, or a keyboard on its way to Undo
    if (!toastUndo.isConnected || !toastBox.matches(':hover, :focus-within')) toastBox.hidden = true;
    else toastTimer = window.setTimeout(hideToast, 1500);
  };

  const commands = new Commands();
  const ctx: AppContext = {
    store, chrome, viewerTz, commands,
    prefsChanged() { views[current].shown?.(); },
    toast(text, undoable = false) {
      toastText.textContent = text;
      toastUndo.textContent = t('Undo');
      toastUndo.title = t('Undo (⌘Z)');
      toastStep = undoable ? store.undoStep : 0;
      if (toastStep) toastBox.append(toastUndo); else toastUndo.remove();
      toastBox.hidden = false;
      // said with the key: by the time the button is found, it may be gone
      announce(toastStep ? `${text} ${t('Undo with ⌘Z.')}` : text);
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(hideToast, toastStep ? 6000 : 4000);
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
    { id: 'view.mail', group: 'go', label: () => t('Go to mail'), keys: ['1'], seq: ['g', 'm'], short: () => t('Mail'), run: () => ctx.show('mail') },
    { id: 'view.calendar', group: 'go', label: () => t('Go to the calendar'), keys: ['2'], seq: ['g', 'c'], short: () => t('Calendar'), run: () => ctx.show('calendar') },
    { id: 'file.save', group: 'file', label: () => t('Save'), shown: '⌘S', run: () => void save() },
    { id: 'file.save-as', group: 'file', label: () => t('Save as…'), shown: '⇧⌘S', run: () => void save(true) },
    { id: 'app.undo', group: 'app', label: () => t('Undo'), shown: '⌘Z', keys: ['z'], enabled: () => store.canUndo, run: () => { store.undo(); } },
    { id: 'app.redo', group: 'app', label: () => t('Redo'), shown: '⇧⌘Z', enabled: () => store.canRedo, run: () => { store.redo(); } },
    { id: 'app.palette', group: 'app', label: () => t('Command palette'), shown: '⌘K',
      run: () => openPalette(ctx, current, (q) => { ctx.show('mail'); views.mail.search?.(q); }) },
    { id: 'app.shortcuts', group: 'app', label: () => t('Keyboard shortcuts'), keys: ['?'], run: () => openShortcuts(ctx) },
    { id: 'app.preferences', group: 'app', label: () => t('Preferences'), shown: '⌘,', run: () => openPreferences(ctx) },
    { id: 'app.offline', group: 'app', label: () => t('Offline mode…'), run: () => openPreferences(ctx, 'offline') },
    { id: 'app.about', group: 'app', label: () => t('About bento/mail'), run: () => openAbout() },
  );
  installSnippetCommands(ctx);
  registerFormatCommands(ctx);

  chrome.logo.addEventListener('click', () => openFileMenu(ctx, chrome.logo));
  chrome.saveMore.addEventListener('click', () => openSaveMenu(ctx, chrome.saveMore));
  chrome.keysBtn.addEventListener('click', () => commands.run('app.shortcuts'));
  chrome.helpBtn.addEventListener('click', () => openHelpMenu(ctx, chrome.helpBtn));
  chrome.prefsBtn.addEventListener('click', () => commands.run('app.preferences'));

  const seqKeys = mountKeySeq(commands);   // g then i, … (goto.ts)
  addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    const typing = !!target && (target.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && e.key.toLowerCase() === 'z' && !typing) {
      e.preventDefault();
      if (e.shiftKey) store.redo(); else store.undo();
      return;
    }
    // ⌘K, also from a text field such as the search box, where it means nothing
    // else. On an Apple keyboard Ctrl+K is not it: there it deletes to the end
    // of the line, in every field.
    if ((appleKeys() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      seqKeys.cancel();
      if (overlayOpen() || views[current].busy?.()) return;
      e.preventDefault();
      commands.run('app.palette');
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && e.key === ',') {
      e.preventDefault();
      if (!overlayOpen() && !views[current].busy?.()) commands.run('app.preferences');
      return;
    }
    if (typing || mod || e.altKey) { seqKeys.cancel(); return; }
    // Enter and Space on a focused control outside the lists are that control's own (a bar button, a menu item)
    if ((e.key === 'Enter' || e.key === ' ') && target?.closest('button, a[href], summary, [role="button"], [role^="menuitem"]') && !target.closest('[role="listbox"], [role="grid"]')) { seqKeys.cancel(); return; }
    if (overlayOpen() || views[current].busy?.()) seqKeys.cancel();
    else if (seqKeys.key(e, current)) { e.preventDefault(); return; }
    // The view's own hand-coded keys first: the arrows and Esc branch on what
    // is open, and an open dialog keeps every other key for itself.
    if (views[current].key?.(e)) { e.preventDefault(); return; }
    if (overlayOpen() || views[current].busy?.()) return;
    const c = commands.forKey(e.key, current);
    if (c && (!c.enabled || c.enabled())) { e.preventDefault(); c.run(); }
  });

  mountMeetings(ctx);   // the next-meeting chip, J, reminders
  wireTips(commands);
  ctx.show(current);
  return ctx;
}
