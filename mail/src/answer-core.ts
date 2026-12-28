// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Answer Reply later: the rules. answer.ts is the screen.
//
// THE STACK is the Reply later list (snooze.ts laterRows) as it stood when the
// screen opened, in the order things were put on it. It is a snapshot: a
// conversation answered on the screen stays on it, marked, so the progress
// line ("2 of 7 answered") counts up instead of the list shrinking under the
// cursor. Whether one is answered is read from the document each time, never
// remembered: Undo puts the flag back and the conversation is open again.
//
// ANSWER AND CLEAR is one mutation for one Store.commit: the reply is kept as
// a draft in Drafts (drafts.ts, the composer's own path) and every message of
// the conversation loses its Reply later flag. One undo takes back both.
// Pure: no DOM, so the rig runs it under node.

import type { MailDoc, MessageSummary } from './model.ts';
import { isApart, type Thread, type ThreadMessage } from './thread.ts';
import { laterRows, setField } from './snooze.ts';
import { storeDraft } from './drafts.ts';

export interface StackItem {
  /** the conversation's id when the screen opened (thread.ts) */
  key: string;
  /** every message of the conversation then: the ones the flag is cleared on */
  ids: string[];
  /** the message a reply answers: the newest one that is not a draft and not
   *  in Trash or Spam (the newest of all when there is no such message) */
  replyTo: ThreadMessage;
  /** the messages the reader shows, oldest first: no drafts, nothing deleted */
  shown: ThreadMessage[];
}

/** The stack, from the conversations as they are now. */
export function answerStack(threads: Thread[]): StackItem[] {
  return laterRows(threads).map((th) => {
    const live = th.items.filter((it) => !isApart(it.folder));
    const real = live.filter((it) => !it.msg.flags.draft);
    const shown = real.length ? real : live.length ? live : th.items;
    return { key: th.id, ids: th.items.map((it) => it.msg.id), replyTo: shown[shown.length - 1], shown };
  });
}

/** Answered: no message of the conversation still in the file (outside Trash
 *  and Spam) carries the Reply later flag. A conversation whose mail is all
 *  gone counts as answered: there is nothing left to answer. */
export function isAnswered(doc: MailDoc, item: Pick<StackItem, 'ids'>, waiting?: Set<string>): boolean {
  if (waiting) return !item.ids.some((id) => waiting.has(id));
  const ids = new Set(item.ids);
  for (const f of doc.folders) {
    if (isApart(f)) continue;
    for (const m of f.messages) if (ids.has(m.id) && m.later) return false;
  }
  return true;
}

/** The ids of every message still on Reply later (outside Trash and Spam):
 *  one pass over the file, for asking isAnswered of a whole stack. */
export function laterIds(doc: MailDoc): Set<string> {
  const out = new Set<string>();
  for (const f of doc.folders) {
    if (isApart(f)) continue;
    for (const m of f.messages) if (m.later) out.add(m.id);
  }
  return out;
}

/** How many of the stack are answered. */
export const answeredCount = (doc: MailDoc, stack: Array<Pick<StackItem, 'ids'>>, waiting = laterIds(doc)): number =>
  stack.reduce((n, it) => n + (isAnswered(doc, it, waiting) ? 1 : 0), 0);

/**
 * Answer and clear, for one commit: `raw` is kept as a draft and the
 * conversation leaves Reply later. Returns the draft's id. With no `raw`, the
 * conversation only leaves Reply later ("Clear without replying").
 */
export function answerAndClear(doc: MailDoc, item: Pick<StackItem, 'ids'>, now: number, draft?: { raw: string; sum: MessageSummary }): string {
  setField(doc, new Set(item.ids), 'later', null);
  return draft ? storeDraft(doc, draft.raw, draft.sum, now) : '';
}

/** The reply's body: what was typed, then the composer's attribution and
 *  quote (replyDraft's text starts with the blank lines that separate them). */
export function replyBody(typed: string, quoted: string): string {
  return typed.replace(/\r\n?/g, '\n').replace(/\s+$/, '') + quoted;
}
