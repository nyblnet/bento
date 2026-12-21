// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The question before a Google Takeout import is added: what it holds
// ("1,234 messages, 18 labels, 312 starred, 40 unread") and one button to add
// it. Nothing is in the document until the person says Import, and then it is
// one commit (mailview.ts), so one undo takes it all back.
//
// Every string is built with textContent; label names are never shown here.

import { el } from './chrome.ts';
import { t } from './i18n.ts';
import { openDialog, count } from './mail-ui.ts';
import type { TakeoutSummary } from './mail-import.ts';

/** Resolves true when the person chose Import, false when they closed it. */
export function askTakeout(sum: TakeoutSummary, skipped: number, others: number): Promise<boolean> {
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
