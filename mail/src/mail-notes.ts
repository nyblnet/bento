// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Notes, subjects and merges on conversations: the mail view's side of
// annotations.ts. The mail view hands this module its thread index and asks it
// for a few things while it draws: the subject to show, a mark for a row, the
// note field at the top of the reader, the items of the More menu, and keys.
//
// KEYS (mail view): w writes a note (Esc leaves the field), ⇧T renames
// the conversation, ⇧M merges it into another. Unmerge is on the More menu of
// a merged conversation. Every change is one named commit, so ⌘Z takes it back.
//
// THE NOTE FIELD is one element for the life of the view. A commit redraws the
// reader, and a field rebuilt under the caret would lose what is being typed,
// so while it has focus its text is left alone. It is saved after a pause in
// typing and when it loses focus, never on every key, and never between a
// press and its click (see afterPress).
//
// Message text is never markup here: every string goes in with textContent or
// as an input's value.

import './mail-notes.css';
import { el } from './chrome.ts';
import { t } from './i18n.ts';
import type { AppContext } from './ctx.ts';
import type { Command } from './commands.ts';
import type { Thread, ThreadIndex } from './thread.ts';
import { isApart } from './thread.ts';
import { icon, openDialog, listDate, type MenuItem } from './mail-ui.ts';
import {
  annotationIndex, resolve, joinsOf, setNote, setSubject, merge, unmerge, type Resolved,
} from './annotations.ts';
import type { MailDoc, ThreadNote } from './model.ts';

export interface NotesDeps {
  ctx: AppContext;
  /** the conversations as last built */
  index(): ThreadIndex;
  /** the conversation a key acts on (open, else under the cursor) */
  target(): Thread | null;
  /** the open conversation */
  opened(): Thread | null;
  /** open a conversation in the reader */
  open(th: Thread): void;
  tz(): string;
}

export interface Notes {
  /** the hand joins for buildThreads, from the document as it is now */
  joins(doc: MailDoc): Array<[string, string]>;
  /** forget what was worked out from the previous document state */
  reset(): void;
  of(th: Thread): Resolved;
  /** the subject to show: the person's own, else the mail's */
  subject(th: Thread): string;
  /** a row's note mark, or null */
  rowMark(th: Thread): HTMLElement | null;
  /** the note field: placed once, under the reader's heading, and never moved
   *  (moving a focused field would take the caret out of it) */
  box: HTMLElement;
  /** fill the reader's heading and the note field for this conversation */
  head(th: Thread, h1: HTMLElement, meta: HTMLElement): void;
  menu(th: Thread): MenuItem[];
  /** lowercased note and subject, for search */
  search(th: Thread): { note: string; subject: string };
  commands(): Command[];
}

const SAVE_AFTER = 800;

export function createNotes(d: NotesDeps): Notes {
  const { ctx } = d;
  const { store } = ctx;
  let ix: Map<string, ThreadNote[]> | null = null;
  let cache = new WeakMap<Thread, Resolved>();
  const of = (th: Thread): Resolved => {
    let r = cache.get(th);
    if (!r) { ix ??= annotationIndex(store.doc); r = resolve(th, ix, store.doc); cache.set(th, r); }
    return r;
  };
  const original = (th: Thread): string => th.items[0].msg.sum.subject || t('(no subject)');
  const shownSubject = (th: Thread): string => of(th).subject || original(th);
  /** the open conversation's id whose original subject is being looked at (viewer state) */
  let showingOriginal = '';

  // ──────────────────────────────────────────────────────── the note field
  const box = el('div', 'mv-note');
  box.hidden = true;
  const noteHead = el('div', 'mv-note-head');
  noteHead.append(icon('note', 13), el('span', '', t('Your note')), el('span', 'mv-note-hint', t('Only in this file. Never sent.')));
  const area = el('textarea', 'mv-note-input');
  area.rows = 1;
  area.placeholder = t('Write a note about this conversation');
  area.setAttribute('aria-label', t('Note on this conversation'));
  area.maxLength = 20000;
  box.append(noteHead, area);
  /** a message id inside the conversation the field belongs to */
  let boundMsg = '';
  let boundId = '';
  /** the conversation whose field was asked for, though it has no note yet */
  let wanted = '';
  let timer = 0;
  let drawing = false;
  /** the last save of this sitting at the field: folded into the next */
  let sitting: { id: string; rev: number; label: string } | null = null;

  const fit = () => { area.style.height = 'auto'; area.style.height = `${Math.min(area.scrollHeight + 2, 420)}px`; };

  // A SAVE NEVER LANDS INSIDE A CLICK. A commit redraws the list and the
  // reader, so a save between a press and its release would remove the element
  // pressed, and the click (on another row, a folder, a button) would be lost.
  // The field loses focus on the press itself, so a save it asks for then waits
  // for the click to finish (or for a moment, when no click follows). What it
  // saves is taken when it is asked for: by then the click may have opened
  // another conversation.
  let pressed = false;
  let queued: Array<() => void> = [];
  let flushTimer = 0;
  const flush = () => {
    clearTimeout(flushTimer);
    const q = queued;
    queued = [];
    for (const f of q) f();
  };
  // A tap sends its mouse events (and moves the focus) after the pointer is
  // up, so a mouse press counts as a press as well.
  window.addEventListener('pointerdown', () => { pressed = true; }, true);
  window.addEventListener('mousedown', () => { pressed = true; }, true);
  const released = () => {
    if (!pressed) return;
    pressed = false;
    clearTimeout(flushTimer);
    if (queued.length) flushTimer = window.setTimeout(flush, 400);
  };
  window.addEventListener('pointerup', released, true);
  window.addEventListener('pointercancel', released, true);
  window.addEventListener('mouseup', released, true);
  window.addEventListener('click', () => { if (queued.length && !pressed) setTimeout(flush, 0); });
  const afterPress = (f: () => void) => { if (pressed || queued.length) queued.push(f); else f(); };

  function saveNote() {
    clearTimeout(timer);
    timer = 0;
    const snap = { msg: boundMsg, id: boundId, text: area.value.replace(/\s+$/, ''), sit: sitting };
    afterPress(() => saveSnap(snap));
  }
  function saveSnap(snap: { msg: string; id: string; text: string; sit: typeof sitting }) {
    // Never from inside a redraw: a commit there would run the store's
    // listeners again while they are drawing. Right after it, then.
    if (drawing) { setTimeout(() => saveSnap(snap), 0); return; }
    const th = snap.msg ? d.index().of.get(snap.msg) : undefined;
    if (!th) return;
    const text = snap.text;
    if (text === of(th).note) return;
    // One sitting at the field is one undo step: a save in a typing pause is
    // replaced by the next one, unless anything else changed in between.
    const sit = snap.sit;
    if (sit && sit.id === snap.id && sit.rev === store.rev && store.undoLabel === sit.label) store.undo();
    const label = text ? t('Edit note') : t('Delete note');
    store.commit((doc) => setNote(doc, d.index().of.get(snap.msg) ?? th, text), label);
    // the next save of this sitting folds into this one, unless the sitting ended
    const next = { id: snap.id, rev: store.rev, label };
    if (sitting === sit) sitting = document.activeElement === area && boundId === snap.id ? next : null;
  }
  area.addEventListener('input', () => { fit(); clearTimeout(timer); timer = window.setTimeout(saveNote, SAVE_AFTER); });
  area.addEventListener('focus', () => { sitting = null; });
  area.addEventListener('blur', () => {
    saveNote();
    const id = boundId;
    const empty = !area.value.trim();
    // the field asked for by w closes again when it is left empty; after the
    // click, so nothing moves under the pointer
    afterPress(() => {
      if (wanted === id) wanted = '';
      if (empty && boundId === id && document.activeElement !== area && !area.value.trim()) box.hidden = true;
    });
  });
  area.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); area.blur(); }
    // ⌘S saves the file: what was typed since the last pause goes in it
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') saveNote();
  });
  // Typing not yet saved when the page is left: save it, and ask, as for any
  // unsaved change.
  window.addEventListener('beforeunload', (e) => {
    if (document.activeElement !== area || !timer) return;
    const th = boundMsg ? d.index().of.get(boundMsg) : undefined;
    if (!th || area.value.replace(/\s+$/, '') === of(th).note) return;
    saveNote();
    e.preventDefault();
    e.returnValue = '';
  });

  function noteFor(th: Thread): void {
    const same = th.id === boundId;
    // Leaving a conversation moves the focus first, and the blur has saved.
    if (!same) clearTimeout(timer);
    boundId = th.id;
    boundMsg = th.items[th.items.length - 1].msg.id;
    const note = of(th).note;
    if (!(same && document.activeElement === area)) {
      area.value = note;
      if (!same) wanted = '';
    }
    box.hidden = !note && wanted !== th.id && document.activeElement !== area;
    if (!box.hidden) requestAnimationFrame(fit);
  }

  function editNote() {
    let th = d.opened();
    if (!th) { const cur = d.target(); if (!cur) return; d.open(cur); th = d.opened(); }
    if (!th) return;
    if (document.activeElement === area) { area.blur(); return; }
    wanted = th.id;
    box.hidden = false;
    fit();
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }

  // ─────────────────────────────────────────────────────────────── rename
  function renameDialog(th: Thread) {
    const r = of(th);
    const input = el('input', 'mv-input');
    input.type = 'text';
    input.maxLength = 300;
    input.value = r.subject || original(th);
    input.setAttribute('aria-label', t('Subject'));
    const orig = el('p', 'mv-dialog-text mv-note-orig', t('In the mail: {subject}', { subject: original(th) }));
    const save = (): void => {
      const v = input.value.trim();
      const next = v === original(th).trim() ? '' : v;
      if (next === r.subject) return;
      store.commit((doc) => setSubject(doc, th, next), t('Rename conversation'));
    };
    const actions = [{ label: t('Rename'), kind: 'primary' as const, run: save }];
    const dlg = openDialog({
      title: t('Rename conversation'), cls: 'mv-renamedlg', body: [input, orig],
      actions: r.subject ? [{
        label: t('Use the original'), tip: t('Show the subject the mail has'),
        run: () => store.commit((doc) => setSubject(doc, th, ''), t('Rename conversation')),
      }, ...actions] : actions,
    });
    input.select();
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); dlg.close(); } });
  }

  // ──────────────────────────────────────────────────────────────── merge
  function mergeDialog(from: Thread) {
    if (from.items.every((it) => isApart(it.folder))) { ctx.toast(t('Mail in Trash or Spam cannot be merged.')); return; }
    const input = el('input', 'mv-input');
    input.type = 'search';
    input.placeholder = t('Find a conversation');
    input.setAttribute('aria-label', t('Find a conversation'));
    input.autocomplete = 'off';
    input.spellcheck = false;
    const list = el('div', 'mv-pick');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', t('Conversations'));
    let shown: Thread[] = [];
    let at = 0;
    const now = Date.now();
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      shown = [];
      for (const th of d.index().threads) {
        if (th === from || th.items.every((it) => isApart(it.folder))) continue;
        if (q) {
          const names = th.items.map((it) => `${it.msg.sum.fromName} ${it.msg.sum.from}`).join(' ');
          if (!`${shownSubject(th)}\n${original(th)}\n${names}`.toLowerCase().includes(q)) continue;
        }
        shown.push(th);
        if (shown.length >= 40) break;
      }
      at = Math.min(at, Math.max(0, shown.length - 1));
      list.replaceChildren();
      if (!shown.length) list.append(el('div', 'mv-pick-none', t('No conversation matches.')));
      shown.forEach((th, i) => {
        const row = el('button', 'mv-pick-row');
        row.type = 'button';
        row.tabIndex = -1;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(i === at));
        row.dataset.key = th.id;
        const who = Array.from(new Set(th.items.map((it) => it.msg.sum.fromName || it.msg.sum.from))).slice(0, 3).join(', ');
        const top = el('span', 'mv-pick-top');
        top.append(el('span', 'mv-pick-subject', shownSubject(th)));
        if (th.items.length > 1) top.append(el('span', 'mv-pick-n', String(th.items.length)));
        top.append(el('time', 'mv-pick-date', listDate(th.latest, d.tz(), now)));
        row.append(top, el('span', 'mv-pick-who', who));
        row.addEventListener('click', () => { pick(th); dlg.close(); });
        list.append(row);
      });
    };
    const mark = () => {
      Array.from(list.children).forEach((n, i) => n.setAttribute('aria-selected', String(i === at)));
      (list.children[at] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' });
    };
    const pick = (into: Thread) => {
      // merge() refuses the same conversation or mail in Trash or Spam: no step then
      try { store.commit((doc) => { if (!merge(doc, from, into)) throw new Error('bento/mail: nothing to merge'); }, t('Merge conversations')); }
      catch { return; }
      ctx.toast(t('Merged into “{subject}”. Undo with ⌘Z.', { subject: shownSubject(into) }));
    };
    const dlg = openDialog({
      title: t('Merge into…'), cls: 'mv-mergedlg',
      body: [el('p', 'mv-dialog-text', t('“{subject}” and the conversation you pick are shown as one from now on. The messages are not changed.', { subject: shownSubject(from) })), input, list],
      actions: [],
    });
    input.addEventListener('input', () => { at = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(shown.length - 1, at + 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); const th = shown[at]; if (th) { pick(th); dlg.close(); } }
    });
    draw();
    input.focus();
  }

  function doUnmerge(th: Thread) {
    try { store.commit((doc) => { if (!unmerge(doc, th)) throw new Error('bento/mail: nothing to unmerge'); }, t('Unmerge conversations')); }
    catch { return; }
    ctx.toast(t('Split back into the conversations it was merged from. Undo with ⌘Z.'));
  }

  function head(th: Thread, h1: HTMLElement, meta: HTMLElement): void {
    const r = of(th);
    if (showingOriginal && showingOriginal !== th.id) showingOriginal = '';
    if (r.subject) {
      const orig = showingOriginal === th.id;
      h1.textContent = orig ? original(th) : r.subject;
      h1.title = orig ? t('Your subject: {subject}', { subject: r.subject }) : t('Original subject: {subject}', { subject: original(th) });
      const chip = el('button', 'mv-chip mv-chip-x mv-renamed', orig ? t('Original') : t('Renamed'));
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(orig));
      chip.title = orig ? t('Show your subject') : t('Show the original subject');
      chip.addEventListener('click', () => {
        showingOriginal = orig ? '' : th.id;
        head(th, h1, meta);
      });
      meta.querySelector('.mv-renamed')?.remove();
      meta.prepend(chip);
    }
    if (r.merged && !meta.querySelector('.mv-merged')) {
      const m = el('span', 'mv-chip mv-merged', t('Merged'));
      m.title = t('Merged by hand. Unmerge it from the More menu.');
      m.prepend(icon('merge', 11));
      meta.append(m);
    }
    noteFor(th);
  }

  // ─────────────────────────────────────────────────────────── the surface
  return {
    joins: (doc) => joinsOf(doc),
    reset() { ix = null; cache = new WeakMap(); },
    of,
    subject: shownSubject,
    rowMark(th) {
      const r = of(th);
      if (!r.note && !r.merged) return null;
      const s = el('span', 'mv-mark-box mv-note-mark');
      if (r.note) {
        s.title = t('Has a note: {note}', { note: r.note.length > 160 ? `${r.note.slice(0, 160)}…` : r.note });
        s.append(icon('note', 13));
      } else {
        s.title = t('Merged by hand');
        s.append(icon('merge', 13));
      }
      return s;
    },
    box,
    head(th, h1, meta) { drawing = true; try { head(th, h1, meta); } finally { drawing = false; } },
    menu(th) {
      const r = of(th);
      const items: MenuItem[] = [
        { label: r.note ? t('Edit note') : t('Add a note'), icon: 'note', tip: t('A private note, kept in this file (w)'), run: () => editNote() },
        { label: t('Rename conversation…'), icon: 'edit', tip: t('Shown in the list and here; the mail keeps its subject (⇧T)'), run: () => renameDialog(th) },
        { label: t('Merge into…'), icon: 'merge', tip: t('Show this and another conversation as one (⇧M)'), run: () => mergeDialog(th) },
      ];
      if (r.merged) items.push({ label: t('Unmerge'), icon: 'merge', run: () => doUnmerge(th) });
      return items;
    },
    search(th) {
      const r = of(th);
      return { note: r.note.toLowerCase(), subject: r.subject.toLowerCase() };
    },
    commands() {
      const has = () => !!d.target();
      return [
        { id: 'mail.note', group: 'triage', label: () => t('Write a note on the conversation'), keys: ['w'], view: 'mail', enabled: has, run: () => editNote() },
        { id: 'mail.rename', group: 'triage', label: () => t('Rename the conversation'), keys: ['T'], shown: '⇧T', view: 'mail', enabled: has,
          run: () => { const th = d.target(); if (th) renameDialog(th); } },
        { id: 'mail.merge', group: 'triage', label: () => t('Merge into another conversation'), keys: ['M'], shown: '⇧M', view: 'mail', enabled: has,
          run: () => { const th = d.target(); if (th) mergeDialog(th); } },
      ];
    },
  };
}
