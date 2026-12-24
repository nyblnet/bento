// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Smart typography as you type — the WIRING. The rules are smartype-rules.ts.
//
// HOW IT RIDES THE EDITOR WITHOUT EDITING IT. editor.ts reads a typed character
// back into the model on `input` and commits it inside a typing run. This
// module listens to the same `input` on the same element, registered later, so
// it runs AFTER the editor's commit and sees the model with the straight
// character already in it. It then replaces that character as its OWN commit:
//
//   breakRun → commit (no run) → the snapshot taken is "with the straight quote"
//
// so the very next ⌘Z takes back just the substitution and leaves what was
// typed — Word's behaviour, and the one thing that makes autocorrect bearable
// when it guesses wrong. A second ⌘Z undoes the typing. The next keystroke
// starts a new undo step (the run was broken), which is what Word does too.
//
// WHAT IS LEFT ALONE: composition (an IME owns the text until it commits),
// code and math, anything next to an atom (a footnote anchor, field,
// citation or cross-reference sits BETWEEN characters, and a replace across it
// would move it), URLs and addresses being typed, a locked copy, and — in a
// TRACKED document — anything that is not the author's own pending insertion:
// rewriting someone else's text, or text that existed before tracking, would
// need a tracked deletion of it, and "reject all" must give back exactly what
// was there. Inside your own fresh insertion it is simply part of what you are
// typing, so reject-all removes it with the rest.
//
// A VIEWER preference, never in the document: whether substitution happens is
// how this person types, like a keyboard setting.

import { t } from './i18n.ts';
import { registerMenuItem, registerReady, type FeatureContext } from './features.ts';
import { spliceText, type Block, type TypeDoc } from './model.ts';
import { renderBlock, numberNotes } from './render.ts';
import { fillFields } from './fields.ts';
import { numberXrefs } from './xref.ts';
import { paintCitations } from './cite.ts';
import { commentsOnEdit, knownAuthor } from './comments.ts';
import { tracking } from './track.ts';
import { smartRule, inLiteralToken, type SmartEdit } from './smartype-rules.ts';

const KEY = 'bento-type-smartype';

export function smartOn(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
function setSmartOn(on: boolean): void {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* storage unavailable */ }
}

/** Marks that make the text under them literal. */
const LITERAL = new Set(['code', 'math']);

/**
 * May this edit be applied to this block? Pure, so the node rig pins it.
 * `author` matters only in a tracked document.
 */
export function editAllowed(b: Block, e: SmartEdit, isTracked: boolean, author: string): boolean {
  const at = e.to - 1;                                 // the typed character
  for (const m of b.marks ?? []) {
    if (LITERAL.has(m.t) && m.from <= at && at < m.to) return false;
    if (LITERAL.has(m.t) && m.from < e.to && e.from < m.to) return false;
    if (m.t === 'del' && m.from < e.to && e.from < m.to) return false;
  }
  // an atom strictly inside the replaced span would be moved or dropped
  const atoms = [...(b.notes ?? []), ...(b.cites ?? []), ...(b.refs ?? []), ...(b.fields ?? [])];
  if (atoms.some(a => a.at > e.from && a.at < e.to)) return false;
  if (isTracked) {
    const own = (b.marks ?? []).some(m => m.t === 'ins' && m.by === author && m.from <= e.from && e.to <= m.to);
    if (!own) return false;
  }
  return true;
}

/** The block after applying the edit — marks, notes and fields shifted with it. */
export function applyEdit(b: Block, e: SmartEdit): Block {
  return spliceText(b, e.from, e.to - e.from, e.insert);
}

/**
 * Replace one block's element and fill in everything a block cannot know about
 * itself: footnote numbers, caption numbers and cross-references, citations,
 * fields. These are DOCUMENT-wide numberings (footnote 3 is 3 because of the
 * two before it), so they are run over the whole editor host — exactly the
 * passes renderBody runs after it builds the blocks. Running them over the new
 * block alone numbered its footnote 1 and painted its references "??".
 * Substitutions are rare (a quote, a dash), so a walk of the host is cheap
 * beside re-rendering it.
 */
function repaintBlock(host: HTMLElement, b: Block, doc: TypeDoc): void {
  const el = host.querySelector<HTMLElement>(`[data-id="${CSS.escape(b.id)}"]`);
  if (!el) return;
  el.replaceWith(renderBlock(b, doc));
  numberNotes(host, doc);
  numberXrefs(host, doc);
  paintCitations(host, doc);
  fillFields(host, doc);
}

let composing = false;

function onInput(ctx: FeatureContext, ev: Event): void {
  const ie = ev as InputEvent;
  if (ie.inputType !== 'insertText' || ie.isComposing || composing || !ie.data) return;
  if (!smartOn() || ctx.store.locked) return;
  const typed = ie.data[ie.data.length - 1];
  if (!/["'\-.)\s0-9]/.test(typed)) return;            // cheap exit for ordinary letters
  const c = ctx.editor.caret();
  if (!c || (c.to !== undefined && c.to !== c.at)) return;
  const blk = ctx.store.block(c.id);
  if (!blk || blk.kind === 'math' || blk.kind === 'image' || blk.kind === 'toc' || blk.kind === 'embed') return;
  const before = blk.text.slice(0, c.at);
  if (before[before.length - 1] !== typed) return;     // the model did not take the keystroke as we think
  if (inLiteralToken(before)) return;
  const edit = smartRule(before);
  if (!edit) return;
  const isTracked = tracking(ctx.store.doc);
  const author = knownAuthor() || 'Anonymous';
  if (!editAllowed(blk, edit, isTracked, author)) return;

  const next = applyEdit(blk, edit);
  ctx.store.breakRun();
  ctx.store.commit(d => {
    const i = d.body.findIndex(b => b.id === c.id);
    if (i >= 0) d.body[i] = next;
    commentsOnEdit(d, c.id, blk.text, next.text);
  }, { scope: { block: c.id } });
  // The next keystroke starts its own step, so ⌘Z after it does not take the
  // substitution back together with the word that followed.
  ctx.store.breakRun();

  // Paint this one block, as the editor does for a tracked keystroke, and put
  // the caret back after the substituted character (a model position).
  repaintBlock(ctx.editor.host, next, ctx.store.doc);
  ctx.editor.setCaret({ id: c.id, at: c.at + edit.insert.length - (edit.to - edit.from) });
  ctx.editor.onChange?.();
}

registerReady(ctx => {
  const host = ctx.editor.host;
  host.addEventListener('compositionstart', () => { composing = true; });
  host.addEventListener('compositionend', () => { composing = false; });
  host.addEventListener('input', ev => onInput(ctx, ev));
});

registerMenuItem({
  id: 'smartype',
  get label() { return smartOn() ? t('Turn off smart quotes and dashes') : t('Turn on smart quotes and dashes'); },
  order: 16,
  run(ctx) {
    setSmartOn(!smartOn());
    ctx.toast(smartOn() ? t('Smart quotes and dashes on') : t('Smart quotes and dashes off'));
  },
});
