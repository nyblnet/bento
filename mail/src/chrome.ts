// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The chrome: one bar over an empty <main id="m-main"> the views mount into.
//
// The bar is slides' bar, organised the same way and in the same words
// (slides is the reference for every app's chrome):
//
//   LEFT    the mark and wordmark (a button: it opens the File menu, what acts
//           on the DOCUMENT), the document title as a ghost field, undo/redo
//   CENTRE  the view switch (views.ts puts it before `tools`)
//   RIGHT   Save, ink-filled, with its caret (the ways to save) and the amber
//           unsaved dot ON it; then the APP cluster: shortcuts, help,
//           preferences. Never the document's.
//
// Descriptions are tooltips, never a second line.
//
// Built with DOM APIs and textContent throughout. The title comes from the
// file, and a mailbox is full of text other people wrote, so nothing
// document-derived is ever parsed as markup here.

import { currentFileName, canWriteInPlace } from '../../kernel/src/save.ts';
import { t } from './i18n.ts';
import type { Store } from './store.ts';

export const APP_NAME = 'bento/mail';

export interface Chrome {
  /** the bar itself */
  bar: HTMLElement;
  /** the bar's right-hand group; views put what they add before it */
  tools: HTMLElement;
  /** the empty view area, `<main id="m-main">` */
  main: HTMLElement;
  /** the mark and wordmark: opens the File menu (views.ts wires it) */
  logo: HTMLButtonElement;
  /** Save's caret: the ways to save (views.ts wires it) */
  saveMore: HTMLButtonElement;
  /** the app cluster's buttons (views.ts wires them) */
  keysBtn: HTMLButtonElement;
  helpBtn: HTMLButtonElement;
  prefsBtn: HTMLButtonElement;
  /** a message that stays until dismissed; '' clears it */
  alert(text: string): void;
  /** repaint the document title (bar and window title) from the store */
  setTitle(): void;
  /** repaint Save (dot, tooltip) and undo/redo from the store */
  paintSave(): void;
}

/** `<tag class=cls>` with text, never markup. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

/** A bar button. */
export function button(cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', `m-btn ${cls}`.trim());
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

// ───────────────────────────────────────────────────────────── bar icons
// The bar's own few, drawn with createElementNS from path data written here
// (lucide-style, the same strokes as slides' bar).

const SVG = 'http://www.w3.org/2000/svg';
const BAR_PATHS: Record<string, string[]> = {
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  redo: ['m15 14 5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  save: ['M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z', 'M17 21v-8H7v8', 'M7 3v5h8'],
  caret: ['m6 9 6 6 6-6'],
  keyboard: ['M4.5 6h15a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z', 'M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10'],
  help: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M9.5 9a2.5 2.5 0 0 1 4.9.8c0 1.7-2.4 2.2-2.4 3.7', 'M12 17h.01'],
  settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z'],
};

export function barIcon(name: string, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of BAR_PATHS[name] ?? []) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

/** The Bento mark: slides' four tiles, with the envelope's flap across the
 *  two right-hand tiles so the mail app reads as mail at 20px. */
function logoMark(): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'm-logo-mark');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('aria-hidden', 'true');
  const rects: Array<[number, number, number, number, number, string]> = [
    [0, 0, 32, 32, 7, '#16273E'],
    [5, 5, 7, 22, 2.5, '#5E7699'],
    [14, 5, 13, 10, 2.5, '#FF9E8A'],
    [14, 17, 13, 10, 2.5, '#F0EBE0'],
  ];
  for (const [x, y, w, h, rx, fill] of rects) {
    const r = document.createElementNS(SVG, 'rect');
    if (x) r.setAttribute('x', String(x));
    if (y) r.setAttribute('y', String(y));
    r.setAttribute('width', String(w));
    r.setAttribute('height', String(h));
    r.setAttribute('rx', String(rx));
    r.setAttribute('fill', fill);
    svg.append(r);
  }
  const flap = document.createElementNS(SVG, 'path');
  flap.setAttribute('d', 'M15.5 6.5 20.5 11 25.5 6.5');
  flap.setAttribute('fill', 'none');
  flap.setAttribute('stroke', '#16273E');
  flap.setAttribute('stroke-width', '1.6');
  flap.setAttribute('stroke-linecap', 'round');
  flap.setAttribute('stroke-linejoin', 'round');
  svg.append(flap);
  return svg;
}

/** An icon-only bar button: `tip` is its tooltip and its accessible name. */
export function barButton(cls: string, iconName: string, tip: string, onClick: () => void, label = ''): HTMLButtonElement {
  const b = button(cls, onClick);
  b.append(barIcon(iconName));
  if (label) b.append(el('span', 'm-btn-label', label));
  setTip(b, tip);
  return b;
}

/** Tooltip and accessible name together, so they never disagree. */
export function setTip(b: HTMLElement, tip: string): void {
  b.title = tip;
  b.setAttribute('aria-label', tip);
}

/**
 * Build the chrome into #app and keep it painted from the store. `save` is
 * the app's save action (main.ts owns it; the keyboard shortcut calls the same
 * one).
 */
export function mountChrome(store: Store, save: (forcePicker?: boolean) => void | Promise<void>): Chrome {
  const app = document.getElementById('app')!;

  const bar = el('header', 'm-bar');

  // The wordmark is a real button: it opens the File menu, so it takes focus,
  // answers Enter and Space, and has a name a screen reader can read (the
  // word hides when the bar is tight, leaving only the mark).
  const logo = el('button', 'm-logo');
  logo.type = 'button';
  const word = el('b', 'm-logo-word');
  word.append('bento', el('span', 'm-slash', '/'), 'mail');
  logo.append(logoMark(), word);
  setTip(logo, t('File — import, export, about'));
  logo.setAttribute('aria-haspopup', 'menu');

  // The document title: a ghost field, as slides' deck title. No box at rest,
  // the field's border on hover, its fill once focused.
  const title = el('input', 'm-title');
  title.type = 'text';
  title.spellcheck = false;
  title.title = t('Mailbox title — shown in the tab and as the suggested file name');
  title.setAttribute('aria-label', t('Mailbox title'));
  const commitTitle = () => {
    const next = title.value.trim();
    if (!next) { title.value = store.doc.title; return; }
    if (next !== store.doc.title) store.commit((doc) => { doc.title = next; }, t('Rename'));
  };
  title.addEventListener('change', commitTitle);
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); title.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); title.value = store.doc.title; title.blur(); }
  });

  const undoBtn = barButton('m-icon', 'undo', t('Undo'), () => store.undo());
  const redoBtn = barButton('m-icon', 'redo', t('Redo'), () => store.redo());
  const history = el('div', 'm-group m-history');
  history.append(undoBtn, redoBtn);

  const tools = el('div', 'm-tools');

  // Save and its caret are one ink-filled unit; the amber dot sits ON Save.
  const saveBtn = button('m-save', () => void save());
  saveBtn.append(barIcon('save'), el('span', 'm-btn-label', t('Save')));
  const dirtyDot = el('span', 'm-dirty');
  saveBtn.append(dirtyDot);
  const saveMore = button('m-save-caret', () => { /* wired by views.ts */ });
  saveMore.append(barIcon('caret', 14));
  setTip(saveMore, t('More ways to save'));
  saveMore.setAttribute('aria-haspopup', 'menu');
  const split = el('div', 'm-split');
  split.append(saveBtn, saveMore);

  const keysBtn = barButton('m-icon', 'keyboard', t('Keyboard shortcuts (?)'), () => { /* views.ts */ });
  const helpBtn = barButton('m-icon', 'help', t('Help'), () => { /* views.ts */ });
  helpBtn.setAttribute('aria-haspopup', 'menu');
  const prefsBtn = barButton('m-icon', 'settings', t('Preferences (⌘,)'), () => { /* views.ts */ });
  const appGroup = el('div', 'm-group m-app');
  appGroup.setAttribute('role', 'group');
  appGroup.setAttribute('aria-label', t('App'));
  appGroup.append(keysBtn, helpBtn, prefsBtn);

  tools.append(split, appGroup);
  bar.append(logo, title, history, tools);

  const main = el('main', 'm-main');
  main.id = 'm-main';

  app.replaceChildren(bar, main);

  // Something the person must read: it stays until dismissed or put right.
  const alertBox = el('div', 'm-alert');
  alertBox.setAttribute('role', 'alert');
  alertBox.hidden = true;
  const alertText = el('span', 'm-alert-text');
  const dismiss = button('m-alert-x', () => { alertBox.hidden = true; });
  dismiss.textContent = t('Dismiss');
  alertBox.append(alertText, dismiss);
  document.body.append(alertBox);
  /** Show a message, or clear it with ''. */
  function alert(text: string) { alertText.textContent = text; alertBox.hidden = text === ''; }

  function setTitle() {
    const name = store.doc.title || t('Untitled');
    if (document.activeElement !== title) title.value = name;
    document.title = `${store.dirty ? '• ' : ''}${name} — ${APP_NAME}`;
  }

  function paintSave() {
    const file = currentFileName();
    dirtyDot.classList.toggle('on', store.dirty);
    const how = canWriteInPlace()
      ? t('Save — rewrite this file in place (⌘S)')
      : t('Save — download an updated copy (⌘S). This browser can’t rewrite the open file.');
    const state = store.dirty
      ? t('Unsaved changes')
      : file ? t('Saved to {file}', { file }) : t('Nothing to save yet');
    setTip(saveBtn, `${how}\n${state}`);
    undoBtn.disabled = !store.canUndo;
    redoBtn.disabled = !store.canRedo;
    setTip(undoBtn, store.canUndo ? t('Undo {what} (⌘Z)', { what: store.undoLabel || t('last change') }) : t('Nothing to undo'));
    setTip(redoBtn, store.canRedo ? t('Redo {what} (⇧⌘Z)', { what: store.redoLabel || t('last change') }) : t('Nothing to redo'));
  }

  store.on(() => { setTitle(); paintSave(); });
  setTitle(); paintSave();

  return { bar, tools, main, logo, saveMore, keysBtn, helpBtn, prefsBtn, alert, setTitle, paintSave };
}
