// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Leaving is an export. The whole mailbox, or one folder, as an mbox file any
// mail program imports (mboxrd: a "From " line before each message, and a
// body line that starts with "From " or ">From " gains one more ">", so the
// split back is exact). Each message is its stored source, byte for byte.

import type { Folder, MailDoc, StoredMessage } from './model.ts';

/** The asctime date an mbox separator carries, always in UTC. */
function asctime(ms: number): string {
  const d = new Date(ms > 0 ? ms : 0);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${day} ${mon} ${String(d.getUTCDate()).padStart(2, ' ')} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} ${d.getUTCFullYear()}`;
}

/** The sender address for the separator line: one bare token, or a placeholder. */
function envelopeFrom(m: StoredMessage): string {
  const a = /[^\s<>"]+@[^\s<>"]+/.exec(m.sum.from ?? '');
  return a ? a[0] : 'MAILER-DAEMON';
}

/** One message as an mboxrd entry. `raw` is a binary string, and so is the result. */
export function mboxEntry(m: StoredMessage): string {
  let body = m.raw.replace(/^(>*From )/gm, '>$1');
  if (!body.endsWith('\n')) body += '\n';
  return `From ${envelopeFrom(m)} ${asctime(m.sum.date)}\n${body}\n`;
}

/** The messages an export of the whole mailbox carries: every folder but Trash and Spam. */
export function exportedFolders(doc: MailDoc): Folder[] {
  return doc.folders.filter((f) => f.role !== 'trash' && f.role !== 'spam');
}

/** An mbox of these messages, oldest first. A binary string. */
export function buildMbox(messages: StoredMessage[]): string {
  return messages.slice().sort((a, b) => (a.sum.date || 0) - (b.sum.date || 0)).map(mboxEntry).join('');
}
