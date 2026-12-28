// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Footnotes as EDITS — the pure half of footnote.ts.
//
// The format has carried footnotes from the start: a note's BODY is a string in
// `doc.footnotes`, keyed by id, and its ANCHOR is a `NoteRef {id, at}` on the
// block it sits in, an atom at an offset like a citation or a cross-reference.
// The renderer draws the anchor, the paginator reserves room at the foot of the
// page, print typesets it there and the CRDT merges `footnotes` as a map. What
// was missing was any way for a person to make one. These are the three edits
// that do it, kept DOM-free so a node rig can hold them to the rules below.
//
// THE RULES, and why each one is here:
//
//  1. ONE NOTE PER OFFSET. render.ts builds the atom map as `Map<at, marker>`
//     for notes, so two notes at the same offset render as ONE marker, and the
//     editor's read-back (readBlock, which reads the DOM) then silently drops
//     the other. Refusing the second insert is the honest answer; the person
//     can move one character along.
//  2. A NOTE BODY IS ONE PARAGRAPH, with no newline in it. Whether a newline
//     may live inside text is an open format question (a soft break), and the
//     note area prints each note as one <p>. So line breaks, tabs and the other
//     separators become a space, control characters go, and the ends are
//     trimmed. Said in the UI by the editor being a single-line affair.
//  3. NOTES GO IN TEXT. Only the blocks the caret types into hold one: not a
//     picture, a formula, an embed or the contents list, whose text is not
//     prose and whose renderers do not draw note atoms.
//  4. ORPHANS ARE KEPT, NOT SWEPT. Deleting a marker by typing removes its
//     NoteRef (the editor reads anchors back from the DOM) and leaves its body
//     in `doc.footnotes`. That is deliberate: ⌘Z on that keystroke restores
//     the marker, and the body must still be there to give it its text. A
//     sweep on every change would also be an edit nobody made, on everyone's
//     undo stack and on the wire. Orphans are simply not listed.

import { uid, type Block, type NoteRef, type TypeDoc } from './model.ts';

/** The block kinds that hold a footnote marker — the ones the caret types into. */
export const NOTE_KINDS: ReadonlySet<Block['kind']> = new Set<Block['kind']>(
  ['para', 'h1', 'h2', 'h3', 'quote', 'ul', 'ol', 'cell', 'caption']);

/** A note longer than this is not a footnote, it is a chapter. */
export const MAX_NOTE_CHARS = 4000;

/** Rule 2: one paragraph of text, no line breaks, no control characters. */
export function cleanNoteText(s: string): string {
  const flat = s
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '')
    .trim();
  // by code point, so the cap can never split a surrogate pair
  const cps = Array.from(flat);
  return cps.length > MAX_NOTE_CHARS ? cps.slice(0, MAX_NOTE_CHARS).join('').trimEnd() : flat;
}

export type InsertCheck = 'ok' | 'no-block' | 'not-text' | 'occupied';

/** May a note be anchored at this position? */
export function canInsertNote(doc: TypeDoc, blockId: string, at: number): InsertCheck {
  const b = doc.body.find(x => x.id === blockId);
  if (!b) return 'no-block';
  if (!NOTE_KINDS.has(b.kind)) return 'not-text';
  const pos = clampAt(b, at);
  if ((b.notes ?? []).some(n => n.at === pos)) return 'occupied';
  return 'ok';
}

const clampAt = (b: Block, at: number): number =>
  Math.max(0, Math.min(Number.isFinite(at) ? Math.floor(at) : 0, b.text.length));

/** A note id nobody in this document is using. */
export function freshNoteId(doc: TypeDoc): string {
  const used = new Set(Object.keys(doc.footnotes));
  for (const b of doc.body) for (const n of b.notes ?? []) used.add(n.id);
  let id = uid('n');
  while (used.has(id)) id = uid('n');
  return id;
}

/**
 * Anchor a new note at (blockId, at) with this body. Mutates `doc` — call it
 * inside ONE store.commit, so the anchor and the body are one undo step.
 * Returns the new note's id, or null when the position is refused.
 */
export function insertNote(doc: TypeDoc, blockId: string, at: number, text: string, id = freshNoteId(doc)): string | null {
  if (canInsertNote(doc, blockId, at) !== 'ok') return null;
  if (doc.footnotes[id] !== undefined) return null;
  const b = doc.body.find(x => x.id === blockId)!;
  const ref: NoteRef = { id, at: clampAt(b, at) };
  b.notes = [...(b.notes ?? []), ref].sort((x, y) => x.at - y.at);
  doc.footnotes[id] = cleanNoteText(text);
  return id;
}

/** Change a note's body. False when there is no such note. */
export function setNoteText(doc: TypeDoc, id: string, text: string): boolean {
  if (doc.footnotes[id] === undefined) return false;
  doc.footnotes[id] = cleanNoteText(text);
  return true;
}

/** Remove a note: its anchor wherever it is, and its body. */
export function deleteNote(doc: TypeDoc, id: string): boolean {
  let hit = doc.footnotes[id] !== undefined;
  for (const b of doc.body) {
    if (!b.notes?.some(n => n.id === id)) continue;
    hit = true;
    const keep = b.notes.filter(n => n.id !== id);
    if (keep.length) b.notes = keep; else delete b.notes;
  }
  delete doc.footnotes[id];
  return hit;
}

/** Where a note's anchor is. */
export function findNote(doc: TypeDoc, id: string): { block: string; at: number } | null {
  for (const b of doc.body) for (const n of b.notes ?? []) if (n.id === id) return { block: b.id, at: n.at };
  return null;
}

/**
 * Every ANCHORED note in reading order, numbered as the page numbers them
 * (render.ts numberNotes counts markers in document order). Orphaned bodies
 * (rule 4) are not here.
 */
export function noteList(doc: TypeDoc): Array<{ id: string; n: number; block: string; at: number; text: string }> {
  const out: Array<{ id: string; n: number; block: string; at: number; text: string }> = [];
  for (const b of doc.body) {
    for (const r of [...(b.notes ?? [])].sort((x, y) => x.at - y.at)) {
      out.push({ id: r.id, n: out.length + 1, block: b.id, at: r.at, text: doc.footnotes[r.id] ?? '' });
    }
  }
  return out;
}
