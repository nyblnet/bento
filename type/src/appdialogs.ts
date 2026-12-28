// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The app's own dialogs: Settings (⚙, ⌘,) and the keyboard-shortcut sheet
// (⌨, ? and ⌘/). They sit in the bar's corner cluster, as slides puts them:
// how to drive the app and how it is set up for you — never the document's.
// About stays about the file and the version (about.ts).
//
// Both dialogs use the About card's look (.t-overlay / .t-dlg) so the three
// read as one set.

import { setTheme, themeChoice, type ThemeChoice } from '../../kernel/src/theme.ts';
import { t, locale, setLocale, localeChoices } from './i18n.ts';
import { knownAuthor, setAuthorName } from './comments.ts';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** ⌘ on a Mac, Ctrl elsewhere — the sheet shows the keys this machine has. */
export const modKey = (s: string): string =>
  MAC ? s : s.replace(/⌘/g, 'Ctrl+').replace(/⇧/g, 'Shift+').replace(/⌥/g, 'Alt+');

interface Frame { card: HTMLElement; close(): void }

/** One modal, the About card's look: Esc and the backdrop close it. */
function frame(label: string, cls: string, onClose?: () => void): Frame {
  const back = document.createElement('div');
  back.className = 't-overlay';
  const card = document.createElement('div');
  card.className = `t-dlg ${cls}`;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', label);
  card.tabIndex = -1;
  const onKey = (e: KeyboardEvent) => {
    // Esc belongs to whatever is on top: the palette can open over this dialog
    const other = (e.target as Element | null)?.closest?.('[role=dialog]');
    if (other && other !== card) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };
  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onKey, true);
    onClose?.();
  };
  back.append(card);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey, true);
  document.body.append(back);
  queueMicrotask(() => card.focus());
  return { card, close };
}

const heading = (text: string, tag = 'h2', cls = 't-dlg-h') => {
  const n = document.createElement(tag);
  n.className = cls;
  n.textContent = text;
  return n;
};
const note = (text: string) => {
  const n = document.createElement('p');
  n.className = 't-note';
  n.textContent = text;
  return n;
};
const row = (label: string, node: HTMLElement) => {
  const r = document.createElement('label');
  r.className = 't-row';
  const s = document.createElement('span');
  s.textContent = label;
  r.append(s, node);
  return r;
};
const footer = (close: () => void) => {
  const foot = document.createElement('div');
  foot.className = 't-dlg-foot';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 't-btn t-primary';
  b.textContent = t('Close');
  b.addEventListener('click', close);
  foot.append(b);
  return foot;
};

export interface SettingsHooks {
  /** Called after the theme changes: the page shadow and grid follow it. */
  onTheme(): void;
  /** Whether a reload would lose anything: the document changed since this page
   *  opened, even if it was saved since (a language switch reloads). */
  isDirty(): boolean;
}

/**
 * Settings — yours, not the document's. Kept in this browser, never written
 * into the file, so the same document can be English and light on one screen
 * and Japanese and dark on another.
 */
export function openSettings(hooks: SettingsHooks): void {
  const { card, close } = frame(t('Settings'), 't-settings');
  card.append(heading(t('Settings'), 'h1', 't-dlg-title'));
  card.append(note(t('These are yours, not the document’s: they are kept in this browser and never written into the file.')));

  // ---- language
  card.append(heading(t('Language')));
  const lang = document.createElement('select');
  lang.id = 'settingsLang';
  for (const c of localeChoices()) {
    const o = document.createElement('option');
    o.value = c.code;
    o.textContent = c.label;
    if (c.code === locale()) o.selected = true;
    lang.append(o);
  }
  const langNote = note('');
  lang.addEventListener('change', () => {
    setLocale(lang.value);
    // The bar, the panels and every label are built once at boot from t(), so
    // a new language needs a fresh start. Reloading reopens THIS file as it
    // is on disk, which a download or a "Save as" since has not changed — so
    // only while the document is still what was opened.
    if (!hooks.isDirty()) { location.reload(); return; }
    langNote.textContent = t('Saved for next time — the interface switches when this file is next opened. Save first, then reopen it to switch now.');
  });
  card.append(row(t('Interface language'), lang), langNote);

  // ---- appearance
  card.append(heading(t('Appearance')));
  const theme = document.createElement('select');
  theme.id = 'settingsTheme';
  for (const [val, label] of [['auto', t('Follow the system')], ['light', t('Light')], ['dark', t('Dark')]] as const) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = label;
    if (themeChoice() === val) o.selected = true;
    theme.append(o);
  }
  theme.addEventListener('change', () => { setTheme(theme.value as ThemeChoice); hooks.onTheme(); });
  card.append(row(t('Theme'), theme));
  card.append(note(t(
    'The theme is yours, not the document’s — it is remembered in this browser and ' +
    'never saved into the file. The PAGE stays white in both, because paper is white ' +
    'and somebody proofing a contract at midnight still has to see what will print.')));

  // ---- you
  card.append(heading(t('You')));
  const name = document.createElement('input');
  name.type = 'text';
  name.placeholder = t('Your name');
  name.value = knownAuthor();
  name.autocomplete = 'off';
  // on change, not per keystroke: a comment made mid-edit attributes to the
  // name as it stood, never to whatever is half-typed here
  const commitName = () => setAuthorName(name.value);
  name.addEventListener('change', commitName);
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { commitName(); name.blur(); } });
  card.append(row(t('Name'), name));
  card.append(note(t(
    'A self-asserted claim, not an identity — this is the name shown beside ' +
    'your comments and tracked changes, and anyone can type any name here. ' +
    'It is remembered in this browser, applies immediately, and is never ' +
    'itself saved into the file (only the comments and changes it signs are).')));

  card.append(footer(close));
}

/** One line of the sheet: what it does, and its keys (⌘ shown as Ctrl off a Mac). */
type Line = [label: string, keys: string];

/**
 * The keyboard sheet. A curated list rather than a dump of the registry: the
 * registry knows key codes, not what a person calls the action, and the order
 * here is the order people learn them in.
 */
export function shortcutGroups(): Array<[string, Line[]]> {
  return [
    [t('Text'), [
      [t('Bold'), '⌘B'], [t('Italic'), '⌘I'], [t('Underline'), '⌘U'], [t('Strikethrough'), '⇧⌘X'],
      [t('Link'), '⌘K'],
    ]],
    [t('Paragraph'), [
      [t('Body'), '⌥⌘0'], [t('Title'), '⌥⌘1'], [t('Heading'), '⌥⌘2'], [t('Subheading'), '⌥⌘3'],
      [t('Numbered list'), '⇧⌘7'], [t('Bulleted list'), '⇧⌘8'],
      [t('Align left'), '⇧⌘L'], [t('Centre'), '⇧⌘E'], [t('Align right'), '⇧⌘R'], [t('Justify'), '⇧⌘J'],
      [t('Indent a list item'), 'Tab'], [t('Outdent a list item'), '⇧Tab'],
      [t('Page break before'), '⌘↵'],
    ]],
    [t('Insert'), [
      [t('Comment'), '⇧⌘M'], [t('Citation'), '⇧⌘C'], [t('Footnote'), '⌥⌘F'],
    ]],
    [t('Document'), [
      [t('Save'), '⌘S'], [t('Save a copy…'), '⇧⌘S'], [t('Print or PDF…'), '⌘P'],
      [t('Find'), '⌘F'], [t('Undo'), '⌘Z'], [t('Redo'), '⇧⌘Z'],
      [t('Find a command…'), '⇧⌘P'], [t('Version history…'), '⌥⇧⌘H'],
    ]],
    [t('App'), [
      [t('Show or hide the outline'), '['], [t('Show or hide the Format panel'), ']'],
      [t('Reading view'), '⇧⌘F'], [t('Focus on the current paragraph'), '⇧⌘D'],
      [t('Keyboard shortcuts'), '⌘/'], [t('Settings'), '⌘,'],
    ]],
  ];
}

/** "⇧⌘L" → ⇧ ⌘ L on a Mac, Shift Ctrl L elsewhere: one key cap per key. */
export const keyParts = (keys: string): string[] =>
  MAC ? keys.match(/[⌘⇧⌥⌃]|Tab|[^⌘⇧⌥⌃]+/g) ?? [keys]
      : modKey(keys).split('+').filter(Boolean);

let sheetOpen: Frame | null = null;

export function openShortcuts(): void {
  if (sheetOpen) { sheetOpen.close(); return; }
  sheetOpen = frame(t('Keyboard shortcuts'), 't-keys', () => { sheetOpen = null; });
  const { card, close } = sheetOpen;
  card.append(heading(t('Keyboard shortcuts'), 'h1', 't-dlg-title'));
  const grid = document.createElement('div');
  grid.className = 't-keys-grid';
  for (const [group, lines] of shortcutGroups()) {
    const sec = document.createElement('section');
    sec.append(heading(group, 'h2', 't-dlg-h'));
    for (const [label, keys] of lines) {
      const r = document.createElement('div');
      r.className = 't-keys-row';
      const l = document.createElement('span');
      l.textContent = label;
      const k = document.createElement('span');
      k.className = 't-keys-k';
      for (const part of keyParts(keys)) {
        const kbd = document.createElement('kbd');
        kbd.textContent = part;
        k.append(kbd);
      }
      r.append(l, k);
      sec.append(r);
    }
    grid.append(sec);
  }
  card.append(grid);
  card.append(footer(close));
}
