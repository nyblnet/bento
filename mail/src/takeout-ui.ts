// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The question before a Google Takeout import is added: what it holds
// ("1,234 messages, 18 labels, 312 starred, 40 unread") and one button to add
// it. Nothing is in the document until the person says Import, and then it is
// one commit (mailview.ts), so one undo takes it all back.
//
// Every string is built with textContent; label names are never shown here.
//
// The same module asks before any import the file cannot hold whole
// (capacity.ts): it says how many messages fit, that the newest come in and
// the rest are left out; and when none fits, it says so and adds nothing.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { openDialog, count } from './mail-ui.ts';
import type { TakeoutSummary } from './mail-import.ts';

/** What an import leaves out: for room (capacity.ts), and over a cap (mime.ts IMPORT_CAPS). */
export interface LeftOut {
  /** new messages that fit and will be imported */
  kept: number;
  /** new messages left out because the file could not be saved with them */
  forRoom: number;
  /** messages too large or malformed, skipped */
  rejected: number;
}

/** The paragraphs that say what is left out, or none. */
function leftOutText(lo: LeftOut): Node[] {
  const out: Node[] = [];
  if (lo.forRoom) {
    out.push(el('p', 'mv-dialog-text mv-import-room', t('This mailbox can hold about {n} more messages before it is too big to save. {kept} of {total} will be imported, the newest first; the rest are left out.', {
      n: count(lo.kept), kept: count(lo.kept), total: count(lo.kept + lo.forRoom),
    })));
  }
  if (lo.rejected) out.push(el('p', 'mv-dialog-text mv-import-rejected', t('{n} messages were too large or malformed and were skipped.', { n: count(lo.rejected) })));
  return out;
}

/** Before an import that leaves messages out for room: resolves true on Import. */
export function askFit(lo: LeftOut): Promise<boolean> {
  return new Promise((resolve) => {
    let said = false;
    const answer = (v: boolean) => { if (!said) { said = true; resolve(v); } };
    openDialog({
      title: t('Import part of this mail'),
      cls: 'mv-import-fit',
      body: leftOutText(lo),
      actions: [{ label: t('Import'), kind: 'primary', run: () => answer(true) }],
      onClose: () => answer(false),
    });
  });
}

/** When no new message fits: says so, and nothing is added. */
export function sayTooFull(lo: LeftOut): Promise<void> {
  return new Promise((resolve) => {
    const body: Node[] = [
      el('p', 'mv-dialog-text mv-import-room', t('This mailbox is too big to save with any more mail, so none of the {total} new messages was imported. Make room by deleting mail, or import into a new mailbox file.', { total: count(lo.forRoom) })),
    ];
    if (lo.rejected) body.push(el('p', 'mv-dialog-text mv-import-rejected', t('{n} messages were too large or malformed and were skipped.', { n: count(lo.rejected) })));
    openDialog({
      title: t('Nothing was imported'),
      cls: 'mv-import-full',
      body,
      cancel: t('Close'),
      actions: [],
      onClose: () => resolve(),
    });
  });
}

/** Resolves true when the person chose Import, false when they closed it. */
export function askTakeout(sum: TakeoutSummary, skipped: number, others: number, lo: LeftOut = { kept: 0, forRoom: 0, rejected: 0 }): Promise<boolean> {
  return new Promise((resolve) => {
    let said = false;
    const answer = (v: boolean) => { if (!said) { said = true; resolve(v); } };
    const body: Node[] = [
      el('p', 'mv-dialog-text mv-takeout-sum', t('{n} messages, {labels} labels, {starred} starred, {unread} unread', {
        n: count(sum.messages), labels: count(sum.labels), starred: count(sum.starred), unread: count(sum.unread),
      })),
      el('p', 'mv-dialog-text', t('Each message goes to the folder Gmail had it in (Inbox, Sent, Drafts, Spam, Trash, or Archive), with its labels, its star and whether it was read.')),
    ];
    if (others) body.push(el('p', 'mv-dialog-text', t('{n} other messages go to the inbox.', { n: count(others) })));
    if (skipped) body.push(el('p', 'mv-dialog-text', t('{n} messages are already in this file and are skipped.', { n: count(skipped) })));
    body.push(...leftOutText(lo));
    if (sum.labelsLeftOut) body.push(el('p', 'mv-dialog-text', t('{n} labels are left out: a mailbox takes at most 500 new labels from one import, and a message at most 100.', { n: count(sum.labelsLeftOut) })));
    openDialog({
      title: t('Import from Gmail'),
      cls: 'mv-takeout',
      body,
      actions: [{ label: t('Import'), kind: 'primary', run: () => answer(true) }],
      onClose: () => answer(false),
    });
  });
}
