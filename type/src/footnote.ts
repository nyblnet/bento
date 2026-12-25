// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Footnotes — insert, edit and delete them.
//
// Everything below the chrome already existed: the anchor atom (render.ts), the
// note area at the foot of the page (paginate.ts, print.ts), the sidenotes in
// the margin, numbering derived from document order, and `footnotes` merging as
// a map under the CRDT. Nothing let a person ADD one. This is that, and it is
// chrome only: the edits are in notes.ts.
//
// THE INSERT IS DEFERRED TO THE COMMIT. ⌘⌥F opens the note editor at the caret
// and nothing touches the document until the note has words in it. Then the
// anchor and the body land in ONE commit — one undo step, one sync op, and no
// empty note left behind by someone who pressed Esc. Inserting first and
// filling in after would have put two steps on the undo stack, sent a blank
// note to every collaborator, and needed a "delete it again" path for Esc.
//
// TRACKED DOCUMENTS REFUSE. A tracked change in this format is an `ins`/`del`
// mark over characters (track.ts), and a note anchor is an atom with no
// characters and a body outside the block, so neither can be recorded as a
// tracked change today. Adding one silently would be exactly the failure a
// tracked document exists to rule out — an edit another party cannot see as an
// edit — so in a tracked document the note editor is read-only and says why.
//
// Note text is the document's, so it is untrusted: everything here is built
// with textContent, never markup.

import './footnote.css';
import { registerKey, registerPanel, registerTool, type FeatureContext } from './features.ts';
import { t } from './i18n.ts';
import { tracking } from './track.ts';
import { canInsertNote, cleanNoteText, deleteNote, findNote, insertNote, noteList, setNoteText } from './notes.ts';

type Target = { kind: 'new'; block: string; at: number; gone?: boolean } | { kind: 'edit'; id: string };

const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
  'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M4 6h10"/><path d="M4 11h10"/><path d="M4 19h8"/><path d="M17 4.5 19 3v6"/>' +
  '<path d="M16.5 9h5"/><path d="M14 19h6" opacity=".55"/></svg>';

let pop: HTMLElement | null = null;
let closeCurrent: ((commit: boolean) => void) | null = null;
/**
 * Asked at the moment of a SAVE, not when the editor opened: Track changes can
 * be switched on (from the menu, or by a collaborator) and the copy can become
 * receive-only while the editor is open. True means "refused": the editor stays
 * open with its text, so nothing the person typed is lost or written untracked.
 */
let refuseCommit: (() => boolean) | null = null;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};

/** The note's number as the page shows it, or the number it will have. */
function numberFor(ctx: FeatureContext, tgt: Target): number {
  const list = noteList(ctx.store.doc);
  if (tgt.kind === 'edit') return list.find(x => x.id === tgt.id)?.n ?? 0;
  const doc = ctx.store.doc;
  const bi = doc.body.findIndex(b => b.id === tgt.block);
  return 1 + list.filter(x => {
    const xi = doc.body.findIndex(b => b.id === x.block);
    return xi < bi || (xi === bi && x.at < tgt.at);
  }).length;
}

function markerEl(ctx: FeatureContext, id: string): HTMLElement | null {
  return ctx.editor.host.querySelector<HTMLElement>(`sup.t-note[data-note="${CSS.escape(id)}"]`);
}

/** Where the caret is on screen — the collapsed range, or its block on an empty line. */
function caretRect(ctx: FeatureContext, block: string): DOMRect {
  // A caret scrolled out of view (set by a list, a palette, a script) gets the
  // editor on screen beside it, not clamped to an edge far from its words.
  const b0 = ctx.editor.host.querySelector<HTMLElement>(`[data-id="${CSS.escape(block)}"]`);
  const r0 = b0?.getBoundingClientRect();
  if (b0 && r0 && (r0.top < 0 || r0.bottom > innerHeight - 160)) b0.scrollIntoView({ block: 'center' });
  const sel = getSelection();
  if (sel && sel.rangeCount) {
    const r = sel.getRangeAt(0).cloneRange();
    r.collapse(false);
    const rect = r.getBoundingClientRect();
    if (rect.width || rect.height) return rect;
  }
  const b = ctx.editor.host.querySelector<HTMLElement>(`[data-id="${CSS.escape(block)}"]`);
  return (b ?? ctx.editor.host).getBoundingClientRect();
}

/** Refuse, with the reason in words, or say nothing and return true. */
function mayEdit(ctx: FeatureContext): boolean {
  if (ctx.store.locked) { ctx.toast(t('This is a view-only copy — it follows the live session but can’t change the document.')); return false; }
  return true;
}

const TRACK_MSG = () => t('Footnotes cannot be recorded as tracked changes yet. Turn off Track changes to add or edit one.');

// ─────────────────────────────────────────────────────────────── the editor

function closePopover(commit = false): void {
  if (commit && refuseCommit?.()) return;
  refuseCommit = null;
  const f = closeCurrent;
  closeCurrent = null;
  pop?.remove();
  pop = null;
  document.removeEventListener('pointerdown', onOutside, true);
  f?.(commit);
}

function onOutside(e: PointerEvent): void {
  if (pop && !pop.contains(e.target as Node)) closePopover(true);
}

function openEditor(ctx: FeatureContext, tgt: Target, rect: DOMRect): void {
  closePopover(false);
  const doc = ctx.store.doc;
  const current = tgt.kind === 'edit' ? doc.footnotes[tgt.id] ?? '' : '';
  const readOnly = ctx.store.locked || tracking(doc);

  const box = el('div', 't-fn-pop');
  box.setAttribute('role', 'dialog');
  const n = numberFor(ctx, tgt);
  const head = el('div', 't-fn-head', tgt.kind === 'new' ? t('New footnote') : t('Footnote {n}').replace('{n}', String(n)));
  head.id = 't-fn-head';
  box.setAttribute('aria-labelledby', head.id);

  const field = el('textarea', 't-fn-text');
  field.rows = 2;
  field.value = current;
  field.setAttribute('aria-label', t('Footnote text'));
  field.readOnly = readOnly;
  // Grows with its text, so a long note is read whole, never scrolled.
  const grow = () => { field.style.height = 'auto'; field.style.height = `${Math.min(field.scrollHeight + 2, 240)}px`; };
  field.addEventListener('input', grow);

  const foot = el('div', 't-fn-foot');
  const btn = (label: string, cls: string, fn: () => void) => {
    const b = el('button', `t-btn ${cls}`, label);
    b.type = 'button';
    // mousedown, so it acts before the outside-click commit can
    b.addEventListener('mousedown', e => { e.preventDefault(); fn(); });
    b.addEventListener('click', e => e.preventDefault());
    return b;
  };

  if (readOnly) {
    foot.append(el('span', 't-fn-why', ctx.store.locked ? '' : TRACK_MSG()));
    foot.append(btn(t('Close'), 't-fn-ok', () => closePopover(false)));
  } else {
    foot.append(el('span', 't-fn-hint', t('Enter to save · Esc to cancel')));
    if (tgt.kind === 'edit') {
      foot.append(btn(t('Delete'), 't-fn-rm', () => {
        if (refuseCommit?.()) return;   // the same re-check as a save
        closeCurrent = null;            // a delete is its own commit; skip the save
        closePopover(false);
        const at = findNote(ctx.store.doc, tgt.id);
        ctx.store.commit(d => { deleteNote(d, tgt.id); }, { scope: 'doc' });
        ctx.refresh();
        if (at) ctx.editor.setCaret({ id: at.block, at: at.at });
      }));
    }
    foot.append(btn(t('Save'), 't-fn-ok', () => closePopover(true)));
  }

  box.append(head, field, foot);

  // Once refused, the editor is read-only for good: a later Enter or click
  // outside closes it without writing, rather than refusing again and again.
  let refused = false;
  refuseCommit = readOnly ? null : () => {
    if (refused) return false;
    const locked = ctx.store.locked, gone = tgt.kind === 'new' && !!tgt.gone;
    if (!locked && !gone && !tracking(ctx.store.doc)) return false;
    const msg = gone ? t('Someone deleted the paragraph this note was for.') : locked
      ? t('This is a view-only copy — it follows the live session but can’t change the document.')
      : TRACK_MSG();
    ctx.toast(msg);
    // the editor turns read-only in place: the words stay, and say why
    refused = true;
    field.readOnly = true;
    foot.replaceChildren(el('span', 't-fn-why', msg), btn(t('Close'), 't-fn-ok', () => closePopover(false)));
    return true;
  };

  closeCurrent = (commit: boolean) => {
    const text = cleanNoteText(field.value);
    if (commit && !readOnly && !refused) {
      if (tgt.kind === 'new') {
        if (text) {
          let id: string | null = null;
          ctx.store.commit(d => { id = insertNote(d, tgt.block, tgt.at, text); }, { scope: 'doc' });
          ctx.refresh();
          if (!id) ctx.toast(t('There is already a footnote here'));
        }
        ctx.editor.setCaret({ id: tgt.block, at: tgt.at });
        return;
      }
      if (text !== current) {
        ctx.store.commit(d => { setNoteText(d, tgt.id, text); }, { scope: 'doc' });
        ctx.refresh();
      }
    }
    const where = tgt.kind === 'new' ? { block: tgt.block, at: tgt.at } : findNote(ctx.store.doc, tgt.id);
    if (where) ctx.editor.setCaret({ id: where.block, at: where.at });
  };

  field.addEventListener('keydown', e => {
    // an IME's Enter confirms the composition, never the note
    if (e.isComposing || e.keyCode === 229) { e.stopPropagation(); return; }
    if (e.key === 'Enter') { e.preventDefault(); closePopover(true); }
    else if (e.key === 'Escape') { e.preventDefault(); closePopover(false); }
    // ⌘Z, ⌘B and friends here belong to the text field, not the document
    e.stopPropagation();
  });
  box.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closePopover(false); }
    e.stopPropagation();
  });

  document.body.appendChild(box);
  pop = box;
  grow();
  const w = box.offsetWidth, h = box.offsetHeight;
  const left = Math.max(8, Math.min(rect.left - 16, innerWidth - w - 8));
  const below = rect.bottom + 8;
  box.style.left = `${left}px`;
  box.style.top = `${below + h < innerHeight ? below : Math.max(8, rect.top - h - 8)}px`;
  // after this frame's pointerdown, or the click that opened us would close us
  setTimeout(() => document.addEventListener('pointerdown', onOutside, true), 0);
  field.focus();
  field.setSelectionRange(field.value.length, field.value.length);
}

// ─────────────────────────────────────────────────────────── the commands

function insertAtCaret(ctx: FeatureContext): void {
  if (pop) { closePopover(true); return; }
  if (!mayEdit(ctx)) return;
  if (tracking(ctx.store.doc)) { ctx.toast(TRACK_MSG()); return; }
  const c = ctx.editor.caret();
  if (!c) { ctx.toast(t('Put the caret where the footnote goes first')); return; }
  // a selection's note goes at its END, after the words it comments on
  const at = c.to !== undefined ? Math.max(c.at, c.to) : c.at;
  const ok = canInsertNote(ctx.store.doc, c.id, at);
  if (ok === 'not-text' || ok === 'no-block') { ctx.toast(t('A footnote can only go in text')); return; }
  if (ok === 'occupied') { ctx.toast(t('There is already a footnote here')); return; }
  // held, so that it follows the words while the note is being written
  const p = ctx.editor.pin(c.id, at);
  openEditor(ctx, { kind: 'new', get block() { return p.id; }, get at() { return p.at; }, get gone() { return !!p.gone; } }, caretRect(ctx, c.id));
}

function editNote(ctx: FeatureContext, id: string, anchor?: Element | null): void {
  if (ctx.store.doc.footnotes[id] === undefined) return;
  const a = anchor ?? markerEl(ctx, id);
  openEditor(ctx, { kind: 'edit', id }, (a ?? ctx.editor.host).getBoundingClientRect());
}

// ────────────────────────────────────────────────────────────── the panel

function paintList(list: HTMLElement, ctx: FeatureContext): void {
  const notes = noteList(ctx.store.doc);
  list.replaceChildren();
  if (!notes.length) {
    list.append(el('p', 't-hint', t('No footnotes yet. Press ⌘⌥F to add one at the caret.')));
    return;
  }
  for (const n of notes) {
    const a = el('a', 't-fn-item');
    a.href = '#';
    a.append(el('b', '', String(n.n)), el('span', '', n.text || t('(empty footnote)')));
    a.addEventListener('click', e => {
      e.preventDefault();
      ctx.editor.setCaret({ id: n.block, at: n.at });
      const m = markerEl(ctx, n.id);
      m?.scrollIntoView({ block: 'center' });
      editNote(ctx, n.id, m);
    });
    list.append(a);
  }
}

// ──────────────────────────────────────────────────────────── registration

registerTool({
  id: 'footnote',
  icon: ICON,
  get title() { return t('Insert footnote (⌘⌥F)'); },
  group: 'insert',
  label: () => t('Footnote'),
  order: 38,
  run: insertAtCaret,
});

// ⌘⌥F, as in Word and Google Docs. Ctrl+Alt+F off the Mac: matched by the
// CHARACTER, so on a layout where AltGr+F types something it stays typing.
// The 'ƒ' twin is what ⌘⌥F reports on a Mac (Option turns f into ƒ) until the
// registry matches physical keys.
registerKey({ key: 'f', mod: true, alt: true, run: insertAtCaret });
registerKey({ key: 'ƒ', mod: true, alt: true, run: insertAtCaret });

registerPanel({
  id: 'footnotes', order: 35,
  get label() { return t('Footnotes'); },
  // a section of Navigate ▸ Figures: like a caption, a note answers "where is it"
  host: 'figuresHost',
  mount(host, ctx) {
    const sec = el('section', 't-fn-sec');
    sec.append(el('div', 't-fn-sechead', t('Footnotes')));
    const list = el('div', 't-fn-list');
    sec.append(list);
    // BESIDE the host, not in it: the figures list repaints with replaceChildren
    host.after(sec);
    paintList(list, ctx);
    ctx.store.on(() => paintList(list, ctx));

    // A marker in the text, or its sidenote in the margin, opens its note.
    ctx.editor.host.addEventListener('click', e => {
      const sup = (e.target as Element | null)?.closest?.('sup.t-note') as HTMLElement | null;
      // Reading view shows the note itself on a tap (reader.ts); two boxes on
      // one marker covered each other. The Footnotes list still edits there.
      if (document.documentElement.classList.contains('t-reading')) return;
      if (sup?.dataset.note) { e.preventDefault(); editNote(ctx, sup.dataset.note, sup); }
    });
    document.getElementById('deco')?.addEventListener('click', e => {
      const side = (e.target as Element | null)?.closest?.('.sidenote') as HTMLElement | null;
      if (side?.dataset.note) editNote(ctx, side.dataset.note, side);
    });
  },
});
