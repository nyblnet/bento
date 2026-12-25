// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// TRACKED CHANGES.
//
// Two jobs are easy to confuse, and this app does both:
//
//   redline.ts  — compare two SNAPSHOTS and report what moved. Derived, needs
//                 nothing in the format, works across a file someone mailed
//                 back. This is the review most contracts actually get.
//   track.ts    — record each edit AS IT IS MADE, attributed. This is what
//                 people mean by "turn on track changes", and it is the one a
//                 lawyer expects to see before signing.
//
// They meet in the middle: both produce ins/del marks, so ONE review UI serves
// both and redline can generate a tracked document.
//
// THE REPRESENTATION. A tracked deletion does not remove characters — it marks
// them. That is the whole trick, and everything below follows from it:
//
//   - rejecting a deletion is possible, because the text never left
//   - the marks ride on the same offsets as every other mark, so spliceText
//     moves them for free and the CRDT merges them like any other mark
//   - a block's `text` is no longer what the document SAYS. Anything reading
//     prose out of a block must skip del ranges, which is what textOf is for.
//
// That last point is the sharp edge. Word count, find, print-to-plain, export:
// each has to decide whether it wants the text with deletions or without.

import type { Block, TypeDoc } from './model.ts';
import { spliceText } from './model.ts';
import { isKnownKind } from './kinds.ts';
import { normalize, type Mark } from './inline.ts';

/** Is the document recording edits? Absent means no — old files are untracked. */
export const tracking = (doc: TypeDoc): boolean => doc.track === true;

/**
 * The prose a reader sees: insertions included, deletions skipped.
 *
 * Defined in model.ts (which this module imports, so it cannot be the other way
 * round) and re-exported here, where callers look for it. wordCount uses the
 * same function, so the count and the text can never disagree.
 */
export { readerText as textOf } from './model.ts';

/** Every tracked mark in the document, with the block it belongs to. */
export interface Change { block: string; mark: Mark; text: string }
export function changes(doc: TypeDoc): Change[] {
  const out: Change[] = [];
  for (const b of doc.body) {
    // a newer build's block kind is read-only here (model.ts isKnownKind):
    // its tracked changes are that build's to review, not this one's
    if (!isKnownKind(b.kind)) continue;
    for (const m of b.marks ?? []) {
      if (m.t === 'ins' || m.t === 'del') out.push({ block: b.id, mark: m, text: b.text.slice(m.from, m.to) });
    }
  }
  return out;
}

/**
 * Re-express an edit as tracked changes.
 *
 * `prev` is the block before the edit and `next` after — which is what the
 * editor has, because it reads the block back out of contentEditable rather
 * than applying operations. The two are diffed by common prefix and suffix:
 * one removal and one insertion, which is what a keystroke, a paste and a
 * type-over-selection each are.
 *
 * The removal is UNDONE — the characters come back — and marked `del`; the
 * insertion is marked `ins`. So the model keeps every character anyone typed
 * or deleted, and the reader is shown the difference.
 */
export interface Span { head: number; removed: string; added: string }

/**
 * What changed between two versions of a block: one removal and one insertion.
 *
 * Exported because the EDITOR needs the same numbers to place the caret. A
 * tracked deletion restores characters the browser had already taken out, so
 * the caret position contentEditable left behind is wrong by exactly the length
 * of the restored text — and computing that from a second, slightly different
 * diff is how the caret ends up one character off on some edits and not others.
 */
export function editSpan(prev: Block, next: Block, caret?: number): Span {
  const a = plainSpaces(prev.text), b = plainSpaces(next.text);
  // Where the caret ended up says exactly WHICH characters a plain insertion or
  // deletion touched. Without it, deleting one of two equal letters is
  // ambiguous, and guessing wrong deletes your own letter while leaving the
  // original marked as yours. An edit that both removed and added falls through.
  if (caret !== undefined && caret >= 0 && caret <= b.length) {
    const grew = b.length - a.length;
    if (grew > 0 && caret >= grew && a === b.slice(0, caret - grew) + b.slice(caret)) {
      return { head: caret - grew, removed: '', added: next.text.slice(caret - grew, caret) };
    }
    if (grew < 0 && b === a.slice(0, caret) + a.slice(caret - grew)) {
      return { head: caret, removed: prev.text.slice(caret, caret - grew), added: '' };
    }
  }
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head
         && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { head, removed: prev.text.slice(head, a.length - tail), added: next.text.slice(head, b.length - tail) };
}

/**
 * The browser swaps an ordinary space for a no-break one, and back, as you type
 * beside it. That is its own bookkeeping, not an edit: compared raw, one swap
 * read as "deleted a space, inserted a space" and struck text nobody touched.
 */
const plainSpaces = (s: string): string => s.replace(/\u00a0/g, ' ');

/** Where the caret belongs after `trackEdit` — past anything just typed. */
export const caretAfter = (s: Span): number => s.head + s.added.length;

/** `b` with [from, to) marked as typed by `by`, and as nobody else's. */
export function asTyped(b: Block, from: number, to: number, by: string, at: string): Block {
  const marks = (b.marks ?? []).flatMap(m => (m.t !== 'ins' && m.t !== 'del') || m.to <= from || m.from >= to ? [m]
    : [{ ...m, to: from }, { ...m, from: to }].filter(x => x.to > x.from));
  return markRange({ ...b, marks }, from, to, 'ins', by, at);
}

export function trackEdit(prev: Block, next: Block, by: string, at: string, caret?: number): Block {
  if (prev.text === next.text) return next;
  const { head, removed, added } = editSpan(prev, next, caret);
  const mine = (i: number): boolean =>
    (prev.marks ?? []).some(m => m.t === 'ins' && m.by === by && m.from <= i && i < m.to);

  // Outside the edit only space/no-break-space can differ (see plainSpaces).
  // Original text keeps the character it had; your own pending words take the
  // browser's, so a space you typed does not stay a no-break one.
  const back = next.text.length - prev.text.length;
  const keep = (i: number, was: number): string => (mine(was) ? next.text[i] : prev.text[was]);
  let text = '';
  for (let i = 0; i < next.text.length; i++) {
    text += i < head ? keep(i, i) : i < head + added.length ? next.text[i] : keep(i, i - back);
  }
  let out: Block = { ...next, text };

  if (added) {
    // Words typed inside someone's deletion (or insertion) land inside its
    // <del> on screen and read back as part of it. They are neither: struck,
    // accepting the deletion would take the new words with it.
    out = asTyped(out, head, head + added.length, by, at);
  }
  // Put the removed characters back after the insertion, struck through — all
  // but your OWN pending insertions, which were never in the document: deleting
  // those is a correction, and keeping them would leave your typo behind when
  // someone rejects every change.
  let where = head + added.length;
  for (let i = 0; i < removed.length;) {
    if (mine(head + i)) { i++; continue; }
    let j = i;
    while (j < removed.length && !mine(head + j)) j++;
    out = restoreStruck(out, where, prev, head + i, head + j, by, at);
    where += j - i;
    i = j;
  }
  return out;
}

/**
 * Put prev.text[from, to) back into `b` at `where`, with the marks it carried,
 * and strike whatever of it was not struck already.
 *
 * The marks are placed by hand rather than by spliceText, whose boundary rule
 * lets a mark that starts at an insertion grow over it — right for typing,
 * wrong here: it would put a neighbour's bold, or a neighbour's `ins`, on
 * restored original text.
 */
function restoreStruck(b: Block, where: number, prev: Block, from: number, to: number, by: string, at: string): Block {
  const n = to - from;
  const marks: Mark[] = [];
  for (const m of b.marks ?? []) {
    if (m.to <= where) marks.push(m);
    else if (m.from >= where) marks.push({ ...m, from: m.from + n, to: m.to + n });
    else marks.push({ ...m, to: where }, { ...m, from: where + n, to: m.to + n });
  }
  const struck: Array<[number, number]> = [];
  for (const m of prev.marks ?? []) {
    const f = Math.max(m.from, from), e = Math.min(m.to, to);
    if (e <= f) continue;
    marks.push({ ...m, from: where + f - from, to: where + e - from });
    if (m.t === 'del') struck.push([f, e]);
  }
  const text = spliceText(b, where, 0, prev.text.slice(from, to));
  let out: Block = { ...text, marks: normalize(marks, text.text.length) };
  struck.sort((x, y) => x[0] - y[0]);
  let p = from;
  for (const [f, e] of [...struck, [to, to] as [number, number]]) {
    if (f > p) out = markRange(out, where + p - from, where + f - from, 'del', by, at);
    p = Math.max(p, e);
  }
  if (!out.marks?.length) { out = { ...out }; delete out.marks; }
  return out;
}

/** Add a mark over a range, merging with an adjacent same-kind mark by the same author. */
function markRange(b: Block, from: number, to: number, t: 'ins' | 'del', by: string, at: string): Block {
  if (to <= from) return b;
  const marks = [...(b.marks ?? [])];
  const touching = marks.findIndex(m => m.t === t && m.by === by && (m.to === from || m.from === to));
  if (touching >= 0) {
    const m = marks[touching];
    marks[touching] = { ...m, from: Math.min(m.from, from), to: Math.max(m.to, to), at };
  } else {
    marks.push({ t, from, to, by, at });
  }
  const out: Block = { ...b, marks: normalize(marks, b.text.length) };
  if (!out.marks?.length) delete out.marks;
  return out;
}

const same = (a: Mark, b: Mark) => a.t === b.t && a.from === b.from && a.to === b.to;

/**
 * Accept or reject one tracked change.
 *
 * accept ins → keep the text, drop the mark      reject ins → drop the text
 * accept del → drop the text                     reject del → keep it, drop the mark
 */
export function resolve(b: Block, mark: Mark, accept: boolean): Block {
  const keepText = mark.t === 'ins' ? accept : !accept;
  if (keepText) {
    const marks = (b.marks ?? []).filter(m => !same(m, mark));
    const out: Block = { ...b };
    if (marks.length) out.marks = marks; else delete out.marks;
    return out;
  }
  // Dropping the text takes the mark with it: spliceText discards marks whose
  // range is entirely inside the removed span.
  const out = spliceText(b, mark.from, mark.to - mark.from, '');
  const marks = (out.marks ?? []).filter(m => !(m.t === mark.t && m.from === mark.from && m.to === mark.from));
  if (marks.length) out.marks = marks; else delete out.marks;
  return out;
}

/** Accept or reject every tracked change in the document, in place. */
export function resolveAll(doc: TypeDoc, accept: boolean): void {
  for (let i = 0; i < doc.body.length; i++) {
    let b = doc.body[i];
    if (!isKnownKind(b.kind)) continue;          // read-only: see changes()
    for (;;) {
      // Re-read the marks each pass: resolving one shifts the offsets of the
      // rest, so a cached list would apply the second change at stale
      // coordinates. Slower, and correct.
      const m = (b.marks ?? []).find(x => x.t === 'ins' || x.t === 'del');
      if (!m) break;
      b = resolve(b, m, accept);
    }
    doc.body[i] = b;
  }
}

// ─────────────────────────────────────────────────────────────── navigation
//
// review.ts needs to answer two questions to put "Next", "Previous" and
// "N of M" on screen: which change (if any) contains the caret, and which
// change is next from wherever the caret happens to be. Both are pure — they
// take a caret POSITION, never touch the DOM, and are exactly the numbers a
// UI needs to move a real caret and scroll a real element into view. Kept
// here, not in review.ts, for the same reason the rest of this file is here:
// so scripts/test-type-track.ts can run them under plain node.

/** The index of the change in `list` whose range contains (blockId, at); -1 if none. */
export function changeAt(list: readonly Change[], blockId: string, at: number): number {
  return list.findIndex(c => c.block === blockId && at >= c.mark.from && at <= c.mark.to);
}

/**
 * Step to the next (`dir` 1) or previous (`dir` -1) tracked change from a
 * caret at (blockId, at), in DOCUMENT ORDER, wrapping past either end.
 *
 * `changes()` walks doc.body in order and, within a block, its marks —
 * already sorted by `from` because `normalize` ends every mutation that way —
 * so `list` arrives in document order already, and "nearest" is simply the
 * first (dir 1) or last (dir -1) candidate in array order. No second sort.
 *
 * The two directions are NOT mirror images, on purpose. Both must skip the
 * change the caret is currently inside — reachable by direct selection or by
 * a previous step — so "Next" twice in a row always advances. `blockId` and
 * `at` are read straight off `editor.caret()` after a step, which reports the
 * START of the just-selected range: so a change's own `from` never counts as
 * "after" it (excluded with a strict `>`), while a change's `to` DOES count
 * as "before" it when the caret sits at or past that same `to` (non-strict
 * `<=`) — because `at` there is some OTHER change's `from`, or plain text,
 * never this change's own start. Get the strictness backwards and either
 * "Next" repeats the change you are already on, or "Previous" does.
 *
 * `blockId` may be null (no caret): dir 1 starts at the first change in the
 * document, dir -1 at the last — so pressing "next" with nothing selected
 * lands on the first change instead of nowhere.
 */
export function stepChange(doc: TypeDoc, list: readonly Change[], blockId: string | null,
                           at: number, dir: 1 | -1): number | null {
  if (!list.length) return null;
  if (blockId === null) return dir === 1 ? 0 : list.length - 1;
  const order = new Map(doc.body.map((b, i) => [b.id, i]));
  const here = order.get(blockId) ?? Number.MAX_SAFE_INTEGER;
  const candidates: number[] = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const ci = order.get(c.block) ?? Number.MAX_SAFE_INTEGER;
    const hit = dir === 1
      ? (ci > here || (ci === here && c.mark.from > at))
      : (ci < here || (ci === here && c.mark.to <= at));
    if (hit) candidates.push(i);
  }
  if (candidates.length) return dir === 1 ? candidates[0] : candidates[candidates.length - 1];
  return dir === 1 ? 0 : list.length - 1;   // wrap
}

// ───────────────────────────────────────────────────────────── display mode
//
// How a reviewer chooses to SEE a tracked document — every mark shown, shown
// as if every change were accepted, or shown as if every change were
// rejected. A VIEWER preference, never the document's: two people opening the
// same contract may want different views of it right now, and neither
// answer belongs in bytes they both sign. Exactly the reasoning
// commentsHidden() in comments.ts already follows, for the same reason.
//
// Kept as a closed, parseable string here — pure, no localStorage, no DOM —
// so the one thing that must be provably true (choosing a view cannot alter
// the document) is checkable by the node rig. review.ts owns the localStorage
// key and the CSS class that actually hides anything; this is just its
// vocabulary, validated.

export type TrackView = 'all' | 'final' | 'original';

/** A stored value, made safe. Anything unrecognised (or absent) is 'all'. */
export const parseTrackView = (v: string | null | undefined): TrackView =>
  v === 'final' || v === 'original' ? v : 'all';
