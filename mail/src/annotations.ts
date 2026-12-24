// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// What a person adds to a conversation: a private note, a subject of their
// own, and conversations they joined by hand. Kept in the file (`doc.threads`)
// so a mailbox handed to someone else carries the annotations with it. None of
// it ever touches a message's source: a renamed subject is a label over the
// list and the reader, a merge is an extra join for thread.ts.
//
// THE KEY. A conversation has no stable id in the file: thread.ts works it out
// on every load. An annotation is therefore keyed by a Message-ID, and it
// belongs to every conversation that holds that id, as a message's own id or
// as one it refers to. A new annotation takes the conversation's ROOT: the
// first id the oldest message refers to (the start of the chain, even when
// that message is not in the file), else the oldest message's own id, else
// `id:` and the stored id of a message that has no Message-ID. Because a
// lookup matches any id in the conversation, the note stays when the root is
// deleted, an older message arrives, or a reply joins two conversations.
//
// MORE THAN ONE ENTRY CAN MATCH (two annotated conversations that a reply or a
// merge joined). They are read in file order: the first carries the
// subject, the notes are shown together, and the next edit writes the joined
// note to the first and clears it from the others. Nothing is ever dropped on
// a read.
//
// Merges live in the ordinary key space only: mail in Trash or Spam is never
// joined by hand to anything, as thread.ts keeps it apart from references.
//
// Pure: no DOM, so the rig runs it under node.

import type { MailDoc, ThreadNote } from './model.ts';
import type { Thread } from './thread.ts';
import { isApart } from './thread.ts';

/** The key a stored message without a Message-ID is known by. */
export const storedKey = (id: string): string => `id:${id}`;

/** Every key that finds this conversation: its messages' own ids and the ids they refer to. */
export function threadKeys(th: Thread): Set<string> {
  const keys = new Set<string>();
  for (const { msg } of th.items) {
    keys.add(msg.sum.msgid ? msg.sum.msgid : storedKey(msg.id));
    for (const r of msg.sum.refs) if (r) keys.add(r);
  }
  return keys;
}

/** The key a NEW annotation on this conversation is written under (see the header). */
export function threadKey(th: Thread): string {
  const first = th.items[0].msg;
  return first.sum.refs.find((r) => !!r) ?? (first.sum.msgid || storedKey(first.id));
}

export interface Resolved {
  /** the entries that match, in file order */
  entries: ThreadNote[];
  /** the notes of every matching entry, joined by a blank line; '' for none */
  note: string;
  /** the subject the person gave it, or '' */
  subject: string;
  /** a hand merge joins this conversation to another */
  merged: boolean;
}

/** An index from key to the annotations under it, built once per document state. */
export function annotationIndex(doc: MailDoc): Map<string, ThreadNote[]> {
  const out = new Map<string, ThreadNote[]>();
  for (const e of doc.threads ?? []) {
    const list = out.get(e.key);
    if (list) list.push(e); else out.set(e.key, [e]);
  }
  return out;
}

export function resolve(th: Thread, index: Map<string, ThreadNote[]>, doc: MailDoc): Resolved {
  const keys = threadKeys(th);
  const hit = new Set<ThreadNote>();
  for (const k of keys) for (const e of index.get(k) ?? []) hit.add(e);
  // file order, so every reader picks the same first entry
  const entries = (doc.threads ?? []).filter((e) => hit.has(e));
  const notes = entries.map((e) => e.note ?? '').filter((n) => n.trim() !== '');
  const subject = entries.find((e) => e.subject)?.subject ?? '';
  const apart = th.items.every((it) => isApart(it.folder));
  const merged = !apart && entries.some((e) => (e.merge ?? []).some((k) => keys.has(k)));
  return { entries, note: notes.join('\n\n'), subject, merged };
}

/**
 * The hand joins thread.ts adds to the reference chains: one pair per merge,
 * as keys (`id:x` names a stored message with no Message-ID).
 */
export function joinsOf(doc: MailDoc): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const e of doc.threads ?? []) for (const k of e.merge ?? []) if (k && k !== e.key) out.push([e.key, k]);
  return out;
}

// ───────────────────────────────────────────────────────────── mutators
// Each runs inside a store commit, on the document being changed. The thread
// is from the index built before the commit: only its messages' keys are read.

function entryFor(doc: MailDoc, th: Thread): ThreadNote {
  const keys = threadKeys(th);
  doc.threads ??= [];
  const found = doc.threads.find((e) => keys.has(e.key));
  if (found) return found;
  const e: ThreadNote = { key: threadKey(th) };
  doc.threads.push(e);
  return e;
}

/** An entry that says nothing and carries nothing unknown goes. */
const bare = (e: ThreadNote): boolean =>
  !e.note && !e.subject && !(e.merge && e.merge.length) && Object.keys(e).every((k) => ['key', 'note', 'subject', 'merge'].includes(k));

function prune(doc: MailDoc): void {
  if (!doc.threads) return;
  for (const e of doc.threads) {
    if (e.note === '') delete e.note;
    if (e.subject === '') delete e.subject;
    if (e.merge && !e.merge.length) delete e.merge;
  }
  doc.threads = doc.threads.filter((e) => !bare(e));
  // a mailbox with no annotations is written as one from before them
  if (!doc.threads.length) delete doc.threads;
}

/** Set the conversation's note. The other matching entries give theirs up: it is in this one now. */
export function setNote(doc: MailDoc, th: Thread, text: string): void {
  const keys = threadKeys(th);
  const first = entryFor(doc, th);
  for (const e of doc.threads ?? []) if (e !== first && keys.has(e.key)) delete e.note;
  const clean = text.replace(/\s+$/, '');
  if (clean) first.note = clean; else delete first.note;
  prune(doc);
}

/** Give the conversation a subject of its own; '' goes back to the one in the mail. */
export function setSubject(doc: MailDoc, th: Thread, subject: string): void {
  const keys = threadKeys(th);
  const first = entryFor(doc, th);
  for (const e of doc.threads ?? []) if (e !== first && keys.has(e.key)) delete e.subject;
  const s = subject.trim();
  if (s) first.subject = s; else delete first.subject;
  prune(doc);
}

/** Join `from` to `into`. Both are shown as one conversation from now on. */
export function merge(doc: MailDoc, from: Thread, into: Thread): boolean {
  // the same conversation, perhaps from another build of the index
  if (from === into || threadKeys(from).has(threadKey(into))) return false;
  if (from.items.every((it) => isApart(it.folder)) || into.items.every((it) => isApart(it.folder))) return false;
  const e = entryFor(doc, from);
  const target = threadKey(into);
  const list = e.merge ?? [];
  if (!list.includes(target)) list.push(target);
  e.merge = list;
  return true;
}

/** Undo every hand join inside this conversation. */
export function unmerge(doc: MailDoc, th: Thread): boolean {
  const keys = threadKeys(th);
  let changed = false;
  for (const e of doc.threads ?? []) {
    if (!keys.has(e.key) || !e.merge) continue;
    const keep = e.merge.filter((k) => !keys.has(k));
    if (keep.length !== e.merge.length) { e.merge = keep; changed = true; }
  }
  prune(doc);
  return changed;
}
