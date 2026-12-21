// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The Files view: every attachment in the mailbox (except Trash and Spam),
// newest first, in the list pane. A name filter and kind chips narrow it;
// Enter or a click opens the conversation at the message that carried the
// file; Save (or d) saves it through the reader's own path, so the same
// checks apply and the bytes are opaque.
//
// The list is files.ts's: read lazily when this view is first shown, in
// slices that yield to the page between them (a progress line says how far),
// and kept in memory by message id. A long list draws a window of rows and
// grows as it is scrolled, like the conversation list.
//
// Every name, sender and subject is a stranger's text: shown with
// textContent, never as markup, and truncated by CSS. Row ids are our own
// counters, never message data.

import './files.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import { FileIndex, filterFiles, attachmentBytes, type FileEntry, type FileKind } from './files.ts';
import { iconButton, icon, listDate, fullDate, byteSize, count } from './mail-ui.ts';
import { saveAttachment } from './mail-reader.ts';

const WINDOW = 200;
const SLICE_MS = 12;
/** how often the rows are redrawn while attachments are still being read */
const DRAW_MS = 250;

export interface FilesEnv {
  ctx: AppContext;
  /** open the conversation at this message */
  open(msgId: string): void;
  /** narrow window: back to the folders pane */
  back(): void;
  /** true while a conversation is open in the reader (the arrows scroll it) */
  reading(): boolean;
}

export interface FilesView {
  root: HTMLElement;
  active(): boolean;
  enter(): void;
  leave(): void;
  /** the document changed */
  refresh(): void;
  /** a key the app did not use; true when handled */
  key(e: KeyboardEvent): boolean;
  /** save the file under the cursor; false when there is none */
  saveCursor(): boolean;
}

// File-kind glyphs: a page with a mark, drawn from path data written here.
const SVG = 'http://www.w3.org/2000/svg';
const PAGE = 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z';
const KIND_PATHS: Record<FileKind, string[]> = {
  image: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M21 15l-5-5L5 21'],
  pdf: [PAGE, 'M14 2v6h6', 'M8 13h8', 'M8 17h5'],
  doc: [PAGE, 'M14 2v6h6', 'M8 13h8', 'M8 17h8', 'M8 9h2'],
  sheet: [PAGE, 'M14 2v6h6', 'M8 12h8v6H8z', 'M12 12v6', 'M8 15h8'],
  other: [PAGE, 'M14 2v6h6'],
};
function kindIcon(kind: FileKind): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', '18'], ['height', '18'], ['fill', 'none'], ['stroke', 'currentColor'],
    ['stroke-width', '1.8'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  for (const d of KIND_PATHS[kind]) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

export function createFilesView(env: FilesEnv): FilesView {
  const { ctx } = env;
  const index = new FileIndex((n) => t('attachment {n}', { n }));
  let on = false;
  let all: FileEntry[] = [];
  let rows: FileEntry[] = [];
  let limit = WINDOW;
  /** the cursor, by identity: message id and attachment position */
  let cursor: { msgId: string; index: number } | null = null;
  let done = false;
  let read = 0, total = 0;
  let timer = 0;
  /** when the rows were last drawn during this reading (0: not yet) */
  let drawn = 0;
  let filterText = '';
  let kind: FileKind | '' = '';

  const kindName = (k: FileKind | ''): string => ({
    '': t('All'), image: t('Images'), pdf: t('PDFs'), doc: t('Documents'), sheet: t('Spreadsheets'), other: t('Other'),
  })[k];

  // ── skeleton
  const root = el('div', 'mvf');
  root.hidden = true;
  const searchBox = el('div', 'mv-search');
  const filter = el('input', 'mvf-filter');
  filter.type = 'search';
  filter.placeholder = t('Filter files by name');
  filter.setAttribute('aria-label', t('Filter files by name'));
  filter.autocomplete = 'off';
  filter.spellcheck = false;
  searchBox.append(icon('search', 15), filter);

  const chips = el('div', 'mvf-chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', t('Kind of file'));
  const chipFor = new Map<FileKind | '', HTMLButtonElement>();
  for (const k of ['', 'image', 'pdf', 'doc', 'sheet', 'other'] as const) {
    const b = el('button', 'mvf-chip', kindName(k));
    b.type = 'button';
    b.dataset.kind = k || 'all';
    b.addEventListener('click', () => { kind = k; paintChips(); render(); });
    chipFor.set(k, b);
    chips.append(b);
  }
  const paintChips = () => { for (const [k, b] of chipFor) b.setAttribute('aria-pressed', String(k === kind)); };
  paintChips();

  const head = el('div', 'mv-list-head');
  const back = iconButton('back', t('Folders'), () => env.back());
  back.classList.add('mv-narrow-only');
  const title = el('h2', 'mv-list-title', t('Files'));
  const countText = el('span', 'mv-list-count');
  head.append(back, title, countText);

  const status = el('div', 'mvf-status');
  status.setAttribute('role', 'status');
  const statusText = el('span', 'mvf-status-text');
  const bar = el('div', 'mv-progress-bar');
  const fill = el('div', 'mv-progress-fill');
  bar.append(fill);
  status.append(statusText, bar);

  const list = el('div', 'mvf-list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', t('Files'));
  list.tabIndex = 0;
  root.append(searchBox, chips, head, status, list);

  // ── data
  function pump() {
    timer = 0;
    if (!on) return;
    const start = performance.now();
    const res = index.collect(ctx.store.doc, () => performance.now() - start < SLICE_MS);
    all = res.files;
    done = res.done;
    read = res.read;
    total = res.total;
    // While reading, the rows are redrawn at most every DRAW_MS (the progress
    // line every slice): drawing a window of rows costs more than a slice of
    // reading, and redrawing it per slice is what stalled the page.
    const now = performance.now();
    if (done || !drawn || now - drawn >= DRAW_MS) { drawn = now; render(true); } else paintStatus();
    if (!done) timer = window.setTimeout(pump, 0);
  }

  // ── drawing
  const cursorAt = (): number => (cursor ? rows.findIndex((f) => f.msgId === cursor!.msgId && f.index === cursor!.index) : -1);

  function rowFor(f: FileEntry, i: number, now: number, tz: string): HTMLElement {
    const row = el('div', 'mvf-row');
    row.setAttribute('role', 'option');
    row.id = `mvf-r${i}`;
    row.dataset.i = String(i);
    const ico = el('span', `mvf-ico mvf-k-${f.kind}`);
    ico.append(kindIcon(f.kind));
    const main = el('div', 'mvf-main');
    const top = el('div', 'mvf-top');
    const name = el('span', 'mvf-name', f.name);
    name.title = f.name;
    const size = el('span', 'mvf-size', byteSize(f.size));
    top.append(name, size);
    const meta = el('div', 'mvf-meta');
    const who = el('span', 'mvf-who', f.fromName || f.from || t('(no sender)'));
    const subj = el('span', 'mvf-subject', f.subject || t('(no subject)'));
    const date = el('time', 'mvf-date', listDate(f.date, tz, now));
    date.title = fullDate(f.date, tz);
    meta.append(who, subj, date);
    main.append(top, meta);
    const save = iconButton('download', t('Save {name}', { name: f.name }), () => {});
    save.classList.add('mvf-save');
    save.tabIndex = -1;
    row.append(ico, main, save);
    return row;
  }

  function appendRows(from: number, to: number) {
    const now = Date.now();
    const tz = ctx.viewerTz();
    const frag = document.createDocumentFragment();
    for (let i = from; i < to; i++) frag.append(rowFor(rows[i], i, now, tz));
    list.querySelector('.mv-more')?.remove();
    list.append(frag);
    if (to < rows.length) {
      const more = el('button', 'mv-btn mv-more', t('Show more ({n} left)', { n: count(rows.length - to) }));
      more.type = 'button';
      more.addEventListener('click', () => grow());
      list.append(more);
    }
  }

  function grow() {
    if (limit >= rows.length) return;
    const from = limit;
    limit = Math.min(rows.length, limit + WINDOW);
    appendRows(from, limit);
    paintCursor();
  }

  function paintCursor() {
    const at = cursorAt();
    let active = '';
    for (const n of Array.from(list.children) as HTMLElement[]) {
      if (n.dataset.i === undefined) continue;
      const is = Number(n.dataset.i) === at;
      n.classList.toggle('mv-cursor', is);
      n.setAttribute('aria-selected', String(is));
      if (is) active = n.id;
    }
    if (active) list.setAttribute('aria-activedescendant', active);
    else list.removeAttribute('aria-activedescendant');
  }

  function paintStatus() {
    status.hidden = done;
    if (!done) {
      statusText.textContent = t('Reading attachments: {read} of {total} messages', { read: count(read), total: count(total) });
      fill.style.width = `${total ? Math.round((read / total) * 100) : 0}%`;
    }
  }

  function render(keep = false) {
    rows = filterFiles(all, filterText, kind);
    const top = keep ? list.scrollTop : 0;
    if (!keep) limit = WINDOW;
    countText.textContent = rows.length === 1 ? t('1 file') : t('{n} files', { n: count(rows.length) });
    paintStatus();
    list.replaceChildren();
    if (!rows.length) {
      if (done || all.length) {
        const none = el('div', 'mv-rows-none');
        none.append(el('p', '', all.length ? t('No file matches.') : t('No attachments in this mailbox.')));
        list.append(none);
      }
    } else appendRows(0, Math.min(Math.max(limit, WINDOW), rows.length));
    // setting it forces a layout of every row drawn: only when it matters
    if (top) list.scrollTop = top;
    paintCursor();
  }

  // ── acting
  function moveCursor(by: number) {
    if (!rows.length) return;
    let i = cursorAt();
    i = i < 0 ? (by > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + by));
    while (i >= limit) grow();
    cursor = { msgId: rows[i].msgId, index: rows[i].index };
    paintCursor();
    list.querySelector(`#mvf-r${i}`)?.scrollIntoView({ block: 'nearest' });
  }

  function openAt(i: number) {
    const f = rows[i];
    if (!f) return;
    cursor = { msgId: f.msgId, index: f.index };
    paintCursor();
    env.open(f.msgId);
  }

  function saveAt(i: number): boolean {
    const f = rows[i];
    if (!f) return false;
    let msg = null;
    for (const folder of ctx.store.doc.folders) { msg = folder.messages.find((m) => m.id === f.msgId) ?? null; if (msg) break; }
    const got = msg ? attachmentBytes(msg, f.index) : null;
    if (!got) { ctx.toast(t('That file is no longer in this mailbox.')); return false; }
    saveAttachment(ctx, f.name, got.bytes);
    return true;
  }

  list.addEventListener('click', (e) => {
    const target = e.target as Element;
    const row = target.closest<HTMLElement>('.mvf-row');
    if (!row?.dataset.i) return;
    const i = Number(row.dataset.i);
    if (target.closest('.mvf-save')) {
      cursor = { msgId: rows[i].msgId, index: rows[i].index };
      paintCursor();
      saveAt(i);
      return;
    }
    openAt(i);
  });
  list.addEventListener('scroll', () => {
    if (limit < rows.length && list.scrollTop + list.clientHeight > list.scrollHeight - 600) grow();
  }, { passive: true });
  list.addEventListener('focus', () => { if (cursorAt() < 0 && rows.length) moveCursor(1); });

  // Enter or Space on one of this view's buttons presses it: the app's own
  // Enter (open) must never take it.
  root.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && (e.target as Element).closest('button')) e.stopPropagation();
  });

  let filterTimer = 0;
  const applyFilter = () => {
    clearTimeout(filterTimer);
    if (filter.value === filterText) return;
    filterText = filter.value;
    render();
  };
  filter.addEventListener('input', () => { clearTimeout(filterTimer); filterTimer = window.setTimeout(applyFilter, 90); });
  filter.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      applyFilter();
      list.focus();
      if (cursorAt() < 0) moveCursor(1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (filter.value) { filter.value = ''; applyFilter(); } else filter.blur();
    }
  });

  return {
    root,
    active: () => on,
    enter() {
      if (on) return;
      on = true;
      drawn = 0;
      root.hidden = false;
      // what is already read, and how much is left, at once; the reading
      // itself starts in the next task, so the key that opened Files
      // returns before any message is parsed
      const res = index.collect(ctx.store.doc, () => false);
      all = res.files;
      done = res.done;
      read = res.read;
      total = res.total;
      render();
      if (!done) timer = window.setTimeout(pump, 0);
    },
    leave() {
      on = false;
      root.hidden = true;
      clearTimeout(timer);
      timer = 0;
    },
    refresh() {
      if (!on) return;
      clearTimeout(timer);
      drawn = 0;
      pump();
    },
    key(e) {
      const reading = env.reading();
      switch (e.key) {
        case 'j': moveCursor(1); return true;
        case 'k': moveCursor(-1); return true;
        case 'ArrowDown': if (reading) return false; moveCursor(1); return true;
        case 'ArrowUp': if (reading) return false; moveCursor(-1); return true;
        case 'Enter': case 'o': {
          const i = cursorAt();
          if (i < 0) return false;
          openAt(i);
          return true;
        }
        case '/': filter.focus(); filter.select(); return true;
        case 'Escape':
          if (filterText || kind) { filter.value = ''; filterText = ''; kind = ''; paintChips(); render(); return true; }
          return false;
      }
      return false;
    },
    saveCursor() {
      const i = cursorAt();
      return i >= 0 && saveAt(i);
    },
  };
}
